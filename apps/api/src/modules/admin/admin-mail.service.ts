import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import { Queue, UnrecoverableError } from "bullmq";
import { createRedis, watchQueue } from "../../security/safe-redis";
import { loadConfig } from "../../config";
import { DatabaseService } from "../../database/database.service";
import { AuthService } from "../auth/auth.service";
import { MailService } from "../auth/mail.service";

export type AdminMailJob = { actorId: string; auditId: string };
const subjects = {
  recruiter_approved: [
    "Your recruiter account was approved",
    "Your Scoutly recruiter account is approved. Sign in to get started.",
  ],
  recruiter_rejected: [
    "Your recruiter application was reviewed",
    "Your Scoutly recruiter application was rejected. Sign in to see the reason and update your company profile.",
  ],
  college_admin_invited: [
    "You were invited to administer a college",
    "Use your invited email address to sign in to Scoutly as a college administrator.",
  ],
} as const;

@Injectable()
export class AdminMailService implements OnModuleDestroy {
  private readonly config = loadConfig();
  private readonly redis = createRedis(this.config.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });
  private queue?: Queue<AdminMailJob>;

  constructor(
    private readonly database: DatabaseService,
    private readonly mail: MailService,
    private readonly auth: AuthService,
  ) {}

  async enqueue(actorId: string, auditId: string) {
    this.queue ??= watchQueue(
      new Queue<AdminMailJob>(this.config.SCOUTLY_QUEUE_NAME, {
        connection: this.redis,
      }),
    );
    await this.queue.add(
      "admin.mail",
      { actorId, auditId },
      {
        jobId: "admin-mail-" + auditId,
        attempts: 5,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: { age: 604800 },
        removeOnFail: { age: 604800 },
      },
    );
  }

  async deliver({ actorId, auditId }: AdminMailJob) {
    const message = await this.database.withRequestTransaction(
      {
        userId: actorId,
        collegeId: null,
        role: "platform_admin",
      },
      async (tx) => {
        const audit = await tx.auditLog.findFirst({
          where: { id: auditId, actorUserId: actorId, resourceType: "user" },
        });
        // A worker can pick up the job before the originating transaction commits.
        if (!audit) throw new Error("Administrative change is not committed");
        if (!audit.resourceId || !Object.hasOwn(subjects, audit.action))
          throw new UnrecoverableError("Unsupported mail event");
        const email = await this.auth.managedEmail(tx, audit.resourceId);
        if (!email) throw new UnrecoverableError("Account is unavailable");
        return {
          email,
          content: subjects[audit.action as keyof typeof subjects],
        };
      },
    );
    await this.mail.sendAdministrativeEmail(
      message.email,
      message.content[0],
      message.content[1],
      this.config.AUTH_ORIGIN + "/login",
      auditId,
    );
  }

  async onModuleDestroy() {
    await this.queue?.close();
    this.redis.disconnect();
  }
}
