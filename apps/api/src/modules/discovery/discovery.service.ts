import type { Page } from "../../http-pagination";
import {
  HttpException,
  HttpStatus,
  Injectable,
  type OnModuleDestroy,
} from "@nestjs/common";
import { createRedis } from "../../security/safe-redis";
import { loadConfig } from "../../config";
import type { Prisma } from "../../generated/prisma/client";
import { RecruitersService } from "../recruiters/recruiters.service";
import { encodeCursor, type DiscoveryQuery } from "./discovery-input";
import { discoverySearchQuery } from "./discovery-query";

type Tx = Prisma.TransactionClient;
const rateScript = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('TTL', KEYS[1])}
`;
type Result = {
  id: string;
  handle: string;
  headline: string;
  department: string | null;
  graduationYear: number | null;
  college: { id: string; name: string };
  skills: string[];
  projects: { id: string; title: string; description: string }[];
  score: number;
};

@Injectable()
export class DiscoveryService implements OnModuleDestroy {
  private readonly config = loadConfig();
  private readonly redis = createRedis(this.config.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });
  constructor(private readonly recruiters: RecruitersService) {}

  async options(tx: Tx, userId: string, page: Page) {
    await this.recruiters.requireApproval(tx, userId);
    return page.finish(
      await tx.college.findMany({
        ...page.prisma,
        where: {
          status: "active",
          ...(this.config.RECRUITER_SCOPE === "opted_in"
            ? { recruiterDiscoveryOptIn: true }
            : {}),
        },
        select: { id: true, name: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
    );
  }

  async search(
    tx: Tx,
    userId: string,
    input: DiscoveryQuery,
    retryAfter: (seconds: number) => void,
  ) {
    await this.recruiters.requireApproval(tx, userId);
    const [count, ttl] = (await this.redis.eval(
      rateScript,
      1,
      "scoutly:discovery:" + userId,
      60,
    )) as [number, number];
    if (count > this.config.DISCOVERY_REQUESTS_PER_MINUTE) {
      retryAfter(Math.max(1, ttl));
      throw new HttpException(
        "Search limit reached. Try again shortly.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    await tx.$queryRaw`SELECT set_config('pg_trgm.word_similarity_threshold', '0.35', true), set_config('scoutly.discovery_scope', ${this.config.RECRUITER_SCOPE}, true)`;

    const rows = await tx.$queryRaw<Result[]>(discoverySearchQuery(input));
    const page = rows.slice(0, input.limit);
    const last = page.at(-1);
    return {
      items: page.map(({ id, score, ...result }) => {
        void id;
        void score;
        return result;
      }),
      nextCursor:
        rows.length > input.limit && last
          ? encodeCursor(last.score, last.id, input.filter)
          : null,
    };
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }
}
