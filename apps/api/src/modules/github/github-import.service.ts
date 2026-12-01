import { createHash, randomBytes } from "node:crypto";
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
} from "@nestjs/common";
import { DelayedError, type Job, Queue, UnrecoverableError } from "bullmq";
import { createRedis, watchQueue } from "../../security/safe-redis";
import { loadConfig } from "../../config";
import { DatabaseService } from "../../database/database.service";
import type { Prisma } from "../../generated/prisma/client";
import { ProfilesService, type Student } from "../profiles/profiles.service";
import {
  GitHubClient,
  GitHubRateLimit,
  type Repository,
} from "./github-client";

type Tx = Prisma.TransactionClient;
export type ImportJob = {
  userId: string;
  collegeId: string;
  connectionId: string;
  selected: string[];
  includeDefault: boolean;
};

export function selectRepositories(
  repos: Repository[],
  selected: string[],
  includeDefault: boolean,
) {
  const included = new Set(selected);
  return repos.filter(
    (repo) =>
      !repo.private &&
      (included.has(String(repo.id)) ||
        (includeDefault && !repo.fork && !repo.archived)),
  );
}

@Injectable()
export class GitHubImportService implements OnModuleDestroy {
  private readonly config = loadConfig();
  private readonly redis = createRedis(this.config.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });
  private queue?: Queue<ImportJob>;

  constructor(
    private readonly github: GitHubClient,
    private readonly database: DatabaseService,
    private readonly profiles: ProfilesService,
  ) {}

  private jobs() {
    return (this.queue ??= watchQueue(
      new Queue<ImportJob>(this.config.SCOUTLY_QUEUE_NAME, {
        connection: this.redis,
      }),
    ));
  }
  private redirect() {
    return new URL("/account/github/callback", this.config.AUTH_ORIGIN).href;
  }

  private async lock(tx: Tx, owner: Student) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"github-import:" + owner.userId}, 0))`;
  }

  private connection(tx: Tx, owner: Student) {
    return tx.importConnection.findFirst({
      where: {
        userId: owner.userId,
        provider: "github",
        githubLogin: { not: null },
        user: { status: "active" },
      },
    });
  }

  async status(tx: Tx, owner: Student) {
    const connection = await this.connection(tx, owner);
    return { login: connection?.githubLogin ?? null };
  }

  async connect(owner: Student) {
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const url = this.github.authorizationUrl(
      state,
      createHash("sha256").update(verifier).digest("base64url"),
      this.redirect(),
    );
    await this.redis.set(
      "scoutly:github:state:" + owner.userId + ":" + state,
      verifier,
      "EX",
      600,
    );
    return { url };
  }

  async callback(tx: Tx, owner: Student, code: string, state: string) {
    const verifier = await this.redis.getdel(
      "scoutly:github:state:" + owner.userId + ":" + state,
    );
    if (!verifier)
      throw new BadRequestException("GitHub connection expired. Start again.");
    const account = await this.github
      .verifyOwnership(code, verifier, this.redirect())
      .catch(() => {
        throw new BadRequestException("GitHub could not verify your account");
      });
    await this.lock(tx, owner);
    const previous = await this.connection(tx, owner);
    if (previous && previous.externalAccountId !== String(account.id))
      throw new BadRequestException(
        "Disconnect the existing GitHub account first",
      );
    const fields = {
      githubLogin: account.login,
      externalAccountId: String(account.id),
    };
    await tx.importConnection.upsert({
      where: { userId_provider: { userId: owner.userId, provider: "github" } },
      update: fields,
      create: {
        ...fields,
        userId: owner.userId,
        collegeId: owner.collegeId,
        provider: "github",
      },
    });
    await this.audit(tx, owner, "github_connect", previous?.id);
    return { login: account.login };
  }

  async enqueue(
    tx: Tx,
    owner: Student,
    selected: string[],
    includeDefault: boolean,
  ) {
    const connection = await this.connection(tx, owner);
    if (!connection) throw new NotFoundException("Connect GitHub first");
    const job = await this.jobs().add(
      "github.import",
      {
        userId: owner.userId,
        collegeId: owner.collegeId,
        connectionId: connection.id,
        selected,
        includeDefault,
      },
      {
        attempts: 4,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: { age: 86400 },
        removeOnFail: { age: 86400 },
      },
    );
    return { id: job.id! };
  }

  async jobStatus(owner: Student, id: string) {
    const queue = this.jobs();
    // Read completion before loading the result so a finished job cannot expose a stale result.
    const state = await queue.getJobState(id);
    const job = await queue.getJob(id);
    if (
      !job ||
      job.name !== "github.import" ||
      job.data.userId !== owner.userId ||
      job.data.collegeId !== owner.collegeId
    )
      throw new NotFoundException("Import not found");
    return {
      state,
      skipped: job.returnvalue?.skipped ?? [],
      imported: job.returnvalue?.imported ?? 0,
    };
  }

  async run(job: Job<ImportJob>, token?: string) {
    const { userId, collegeId, connectionId, selected, includeDefault } =
      job.data;
    const owner = { userId, collegeId, role: "student" } as const;
    try {
      const connection = await this.database.withRequestTransaction(
        owner,
        (tx) => this.connection(tx, owner),
      );
      if (!connection?.githubLogin || connection.id !== connectionId)
        throw new UnrecoverableError("GitHub connection no longer available");
      const repos = await this.github.repositories({
        id: Number(connection.externalAccountId),
        login: connection.githubLogin,
      });
      const eligible = repos.filter(
        (repo) =>
          !repo.private &&
          String(repo.owner.id) === connection.externalAccountId,
      );
      let imported = 0;
      for (const repo of selectRepositories(
        eligible,
        selected,
        includeDefault,
      )) {
        const languages = await this.github.languages(repo);
        imported += await this.database.withRequestTransaction(
          owner,
          async (tx) => {
            await this.lock(tx, owner);
            if ((await this.connection(tx, owner))?.id !== connectionId)
              throw new UnrecoverableError(
                "GitHub connection no longer available",
              );
            return this.profiles.createGitHubDraft(tx, owner, repo, languages);
          },
        );
      }
      return {
        imported,
        skipped: eligible
          .filter(
            (repo) =>
              (repo.fork || repo.archived) &&
              !selected.includes(String(repo.id)),
          )
          .map((repo) => ({
            id: String(repo.id),
            name: repo.name,
            fork: repo.fork,
            archived: repo.archived,
          })),
      };
    } catch (error) {
      if (
        error instanceof GitHubRateLimit &&
        token &&
        job.attemptsStarted < 10
      ) {
        await job.moveToDelayed(error.retryAt, token);
        throw new DelayedError();
      }
      if (error instanceof UnrecoverableError) throw error;
      throw new Error("GitHub import could not complete", { cause: error });
    }
  }

  private audit(tx: Tx, owner: Student, action: string, resourceId?: string) {
    return tx.auditLog.createMany({
      data: {
        actorUserId: owner.userId,
        collegeId: owner.collegeId,
        action,
        resourceType: "import_connection",
        resourceId,
      },
    });
  }

  async disconnect(tx: Tx, owner: Student, deleteDrafts: boolean) {
    await this.lock(tx, owner);
    const connection = await this.connection(tx, owner);
    await tx.importConnection.deleteMany({
      where: { userId: owner.userId, provider: "github" },
    });
    if (deleteDrafts) await this.profiles.deleteGitHubDrafts(tx, owner);
    await this.audit(tx, owner, "github_disconnect", connection?.id);
  }

  async onModuleDestroy() {
    await this.queue?.close();
    this.redis.disconnect();
  }
}
