import {
  HttpException,
  HttpStatus,
  Injectable,
  type OnModuleDestroy,
} from "@nestjs/common";
import Redis from "ioredis";
import { loadConfig } from "../../config";
import { Prisma } from "../../generated/prisma/client";
import { RecruitersService } from "../recruiters/recruiters.service";
import { encodeCursor, type DiscoveryQuery } from "./discovery-input";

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
  private readonly redis = new Redis(this.config.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });
  constructor(private readonly recruiters: RecruitersService) {}

  async options(tx: Tx, userId: string) {
    await this.recruiters.requireApproval(tx, userId);
    return tx.college.findMany({
      where: {
        status: "active",
        ...(this.config.RECRUITER_SCOPE === "opted_in"
          ? { recruiterDiscoveryOptIn: true }
          : {}),
      },
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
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

    const predicates: Prisma.Sql[] = [];
    const text = input.q.toLowerCase();
    const matching = Prisma.sql`websearch_to_tsquery('english'::regconfig, ${text})`;
    const score = text
      ? Prisma.sql`CASE WHEN p.document @@ ${matching} THEN 100000 + round(100000 * ts_rank_cd(p.document, ${matching}))::int
      ELSE round(100000 * word_similarity(${text}, p.search_text))::int END`
      : Prisma.sql`0`;
    if (text)
      predicates.push(
        Prisma.sql`(p.document @@ ${matching} OR ${text} <% p.search_text)`,
      );
    if (input.college)
      predicates.push(Prisma.sql`p.college_id = ${input.college}::uuid`);
    if (input.graduationYear !== undefined)
      predicates.push(Prisma.sql`p.graduation_year = ${input.graduationYear}`);
    if (input.department)
      predicates.push(
        Prisma.sql`lower(p.department) = lower(${input.department})`,
      );
    if (input.hasProjects !== undefined)
      predicates.push(Prisma.sql`(p.project_count > 0) = ${input.hasProjects}`);
    if (input.skills.length) {
      const skills = Prisma.sql`ARRAY[${Prisma.join(input.skills)}]::text[]`;
      predicates.push(
        input.skillMode === "all"
          ? Prisma.sql`p.skill_slugs @> ${skills}`
          : Prisma.sql`p.skill_slugs && ${skills}`,
      );
    }
    const where = predicates.length
      ? Prisma.sql`WHERE ${Prisma.join(predicates, " AND ")}`
      : Prisma.empty;
    const after = input.after
      ? Prisma.sql`WHERE (score < ${input.after.score} OR (score = ${input.after.score} AND id > ${input.after.id}::uuid))`
      : Prisma.empty;

    const rows = await tx.$queryRaw<Result[]>`
      WITH ranked AS (
        SELECT p.profile_id AS id, p.handle, p.headline, p.department, p.graduation_year AS "graduationYear",
          jsonb_build_object('id', c.id, 'name', c.name) AS college, p.skill_names AS skills,
          p.top_projects AS projects, ${score} AS score
        FROM public.discovery_profiles p JOIN public.colleges c ON c.id = p.college_id ${where}
      )
      SELECT * FROM ranked ${after} ORDER BY score DESC, id ASC LIMIT ${input.limit + 1}
    `;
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
