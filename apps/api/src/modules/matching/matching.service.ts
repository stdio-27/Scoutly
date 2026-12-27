import { decodeCursor, encodeCursor, type Page } from "../../http-pagination";
import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { loadConfig } from "../../config";
import { DatabaseService } from "../../database/database.service";
import { Prisma } from "../../generated/prisma/client";
import { OpeningsService } from "../openings/openings.service";
import { ProfilesService } from "../profiles/profiles.service";
import { normalizeSkill } from "../profiles/profile-input";
import {
  breakdownSchema,
  rankCursor,
  studentMatchCursor,
  type rankQuery,
} from "./matching-contract";
import { eligibility, scoreMatch, scoreVersion, type Proof } from "./scoring";

type Tx = Prisma.TransactionClient;
type Candidate = { openingId: string; profileId: string };
type Rating = {
  score: number;
  mustCoverage: number;
  breakdown: Prisma.JsonValue;
};
const githubProof = z.object({
  ownerId: z.string(),
  fork: z.literal(false),
  archived: z.literal(false),
  verifiedLanguages: z
    .array(
      z
        .string()
        .max(100)
        .refine((name) => !/\p{Cs}/u.test(name)),
    )
    .max(100),
  verifiedRepoUrl: z.url({ protocol: /^https$/, hostname: /^github\.com$/ }),
});

function trustedGithub(
  project: {
    source: string;
    githubRepoId: string | null;
    githubOwner: string | null;
    githubMetadata: unknown;
  },
  connection?: { externalAccountId: string; githubLogin: string | null },
) {
  if (
    project.source !== "github" ||
    !project.githubRepoId ||
    !connection?.githubLogin ||
    project.githubOwner?.toLowerCase() !== connection.githubLogin.toLowerCase()
  )
    return;
  const metadata = githubProof.safeParse(project.githubMetadata);
  if (
    metadata.success &&
    metadata.data.ownerId === connection.externalAccountId
  )
    return metadata.data;
}

@Injectable()
export class MatchingService {
  private readonly config = loadConfig();
  private readonly weights = {
    proven: this.config.MATCH_PROVEN_WEIGHT,
    claimed: this.config.MATCH_CLAIMED_WEIGHT,
    niceBonusPoints: this.config.MATCH_NICE_BONUS_POINTS,
  };
  readonly version = scoreVersion(this.weights);

  constructor(
    private readonly database: DatabaseService,
    private readonly openings: OpeningsService,
    private readonly profiles: ProfilesService,
  ) {}

  async activateVersion() {
    await this.database.withMatchingTransaction(
      (tx) => tx.$executeRaw`
      INSERT INTO public.match_worker_version (score_version) VALUES (${this.version})
      ON CONFLICT (id) DO UPDATE SET score_version = excluded.score_version
      WHERE match_worker_version.score_version IS DISTINCT FROM excluded.score_version
    `,
    );
  }

  async pending() {
    return this.database.withMatchingTransaction(
      (tx) => tx.$queryRaw<Candidate[]>`
      SELECT c.opening_id AS "openingId", c.profile_id AS "profileId"
      FROM public.match_candidates c
      LEFT JOIN public.match_results r ON r.opening_id = c.opening_id AND r.student_profile_id = c.profile_id
      WHERE EXISTS (SELECT 1 FROM public.match_worker_version WHERE score_version = ${this.version})
        AND (r.id IS NULL OR r.score_version <> ${this.version}
          OR r.opening_revision <> c.opening_revision OR r.profile_revision <> c.profile_revision)
      ORDER BY c.opening_id, c.profile_id
      LIMIT ${this.config.MATCH_BATCH_SIZE}
    `,
    );
  }

  async sweep(version: string) {
    if (version !== this.version) return;
    await this.database.withMatchingTransaction(
      (tx) => tx.$executeRaw`
      DELETE FROM public.student_match_pages WHERE (snapshot_id, opening_id) IN (
        SELECT snapshot_id, opening_id FROM public.student_match_pages
        WHERE expires_at <= statement_timestamp() ORDER BY expires_at LIMIT 2000
      )
    `,
    );
    for (const candidate of await this.pending())
      await this.recompute(candidate, version);
  }

  async recompute({ openingId, profileId }: Candidate, version = this.version) {
    if (version !== this.version) return;
    await this.database.withMatchingTransaction(async (tx) => {
      const active = await tx.$queryRaw<{ scoreVersion: string }[]>`
        SELECT score_version AS "scoreVersion" FROM public.match_worker_version WHERE id FOR SHARE
      `;
      if (active[0]?.scoreVersion !== version) return;
      const current = await tx.$queryRaw<
        { openingRevision: bigint; profileRevision: bigint }[]
      >`
        SELECT opening_revision AS "openingRevision", profile_revision AS "profileRevision"
        FROM public.match_candidates WHERE opening_id = ${openingId}::uuid AND profile_id = ${profileId}::uuid
      `;
      if (!current[0]) return;
      const revisions = { ...current[0], scoreVersion: this.version };
      const key = { openingId, studentProfileId: profileId };
      const where = { openingId_studentProfileId: key };
      const previous = await tx.matchResult.findUnique({
        where,
        select: {
          openingRevision: true,
          profileRevision: true,
          scoreVersion: true,
        },
      });
      if (
        previous &&
        previous.openingRevision === revisions.openingRevision &&
        previous.profileRevision === revisions.profileRevision &&
        previous.scoreVersion === this.version
      )
        return;

      const opening = await this.openings.matchingOpening(tx, openingId);
      const profile = await this.profiles.matchingEvidence(tx, profileId);
      if (!opening || !profile || eligibility(opening, profile) !== "eligible")
        return;
      const result = await this.applicationRating(tx, opening, profile);
      const fields = { ...revisions, ...result };
      await tx.matchResult.upsert({
        where,
        update: fields,
        create: { ...key, collegeId: profile.collegeId, ...fields },
      });
    });
  }

  async applicationRating(
    tx: Tx,
    opening: NonNullable<
      Awaited<ReturnType<OpeningsService["matchingOpening"]>>
    >,
    profile: NonNullable<
      Awaited<ReturnType<ProfilesService["matchingEvidence"]>>
    >,
  ) {
    const projects = profile.projects.map((project) => {
      const github = trustedGithub(project, profile.user.importConnections[0]);
      return {
        id: project.id,
        title: project.title,
        repoUrl: project.repoUrl,
        demoUrl: project.demoUrl,
        linkedSlugs: project.skills.map(({ skill }) => skill.slug),
        importedSlugs:
          github?.verifiedLanguages.map(
            (language) => normalizeSkill(language).slug,
          ) ?? [],
        githubUrl: github?.verifiedRepoUrl,
      };
    });
    const claims = profile.skills.map(({ skill }) => skill.slug);
    const canonical = await this.profiles.matchingCanonicalSkills(tx, [
      ...opening.requirements.map(({ skill }) => skill.slug),
      ...claims,
      ...projects.flatMap(({ linkedSlugs, importedSlugs }) => [
        ...linkedSlugs,
        ...importedSlugs,
      ]),
    ]);
    const claimIds = new Set(
      claims.flatMap((slug) => canonical.get(slug)?.id ?? []),
    );
    const proof = new Map<string, Proof[]>();
    for (const project of projects) {
      const linksBySkill = new Map<string, Set<string>>();
      for (const [slugs, links] of [
        [project.linkedSlugs, [project.repoUrl, project.demoUrl]],
        [project.importedSlugs, [project.githubUrl]],
      ] as const) {
        for (const slug of slugs) {
          const skillId = canonical.get(slug)?.id;
          if (!skillId) continue;
          const projectLinks = linksBySkill.get(skillId) ?? new Set<string>();
          for (const link of links) if (link) projectLinks.add(link);
          linksBySkill.set(skillId, projectLinks);
        }
      }
      for (const [id, links] of linksBySkill) {
        const item = {
          projectId: project.id,
          title: project.title,
          links: [...links],
        };
        const items = proof.get(id);
        if (items) items.push(item);
        else proof.set(id, [item]);
      }
    }
    return scoreMatch(
      opening.requirements.map(
        ({ id, skillId, kind, proofExpected, skill }) => ({
          id,
          skillId: canonical.get(skill.slug)?.id ?? skillId,
          skill: canonical.get(skill.slug)?.name ?? skill.name,
          kind,
          proofExpected,
        }),
      ),
      claimIds,
      proof,
      this.weights,
    );
  }

  private async createStudentMatchSnapshot(
    tx: Tx,
    userId: string,
    snapshot: string,
  ) {
    const profile = await this.profiles.matchingProfile(tx, { userId });
    const openings = await this.openings.matchingOpenings(tx);
    const results = profile
      ? await tx.matchResult.findMany({
          where: {
            studentProfileId: profile.id,
            scoreVersion: this.version,
          },
          select: { openingId: true, score: true },
        })
      : [];
    const scores = new Map(
      results.map(({ openingId, score }) => [openingId, score]),
    );
    const rows = openings.flatMap((opening) => {
      const status = eligibility(opening, profile);
      if (status === "ineligible") return [];
      const score =
        status === "complete_profile" ? null : (scores.get(opening.id) ?? null);
      return [
        {
          id: opening.id,
          score,
          state:
            status === "complete_profile"
              ? "complete_profile"
              : score === null
                ? "pending"
                : "scored",
        },
      ];
    });
    await tx.$executeRaw`
      INSERT INTO public.student_match_pages(snapshot_id, user_id, college_id, opening_id, score, state, expires_at)
      SELECT ${snapshot}::uuid, ${userId}::uuid, scoutly_context.college_id(), source.id, source.score, source.state,
        statement_timestamp() + make_interval(mins => ${this.config.MATCH_LIST_SNAPSHOT_MINUTES}::int)
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS source(id uuid, score integer, state text)
      JOIN public.openings visible ON visible.id = source.id
    `;
  }

  async studentMatches(
    tx: Tx,
    userId: string,
    page: Page,
    token: unknown,
    includeOpening: boolean,
  ) {
    const scope = "student-match-list:" + userId;
    let cursor: z.infer<typeof studentMatchCursor> | undefined;
    if (token !== undefined) {
      try {
        cursor = studentMatchCursor.parse(
          decodeCursor(
            scope,
            z
              .string()
              .max(600)
              .regex(/^[\w-]+$/)
              .parse(token),
          ),
        );
      } catch {
        throw new BadRequestException("Invalid match cursor");
      }
      if (cursor.version !== this.version)
        throw new BadRequestException("Scores changed. Reload the first page.");
    }
    const snapshot = cursor?.snapshot ?? randomUUID();
    if (!cursor) await this.createStudentMatchSnapshot(tx, userId, snapshot);
    else {
      const [current] = await tx.$queryRaw<{ found: boolean }[]>`
        SELECT EXISTS (SELECT FROM public.student_match_pages
          WHERE snapshot_id = ${snapshot}::uuid AND expires_at > statement_timestamp()) AS found
      `;
      if (!current.found)
        throw new BadRequestException(
          "Match cursor expired. Reload the first page.",
        );
    }
    const rows = await tx.$queryRaw<
      {
        id: string;
        score: number | null;
        state: "scored" | "pending" | "complete_profile";
      }[]
    >`
      SELECT matched.opening_id AS id, matched.score, matched.state
      FROM public.student_match_pages matched
      JOIN public.openings visible ON visible.id = matched.opening_id
      WHERE matched.snapshot_id = ${snapshot}::uuid AND matched.expires_at > statement_timestamp()
      ${cursor ? Prisma.sql`AND (-coalesce(matched.score, -1), matched.opening_id) > (${-cursor.score}, ${cursor.id}::uuid)` : Prisma.empty}
      ORDER BY coalesce(matched.score,-1) DESC, matched.opening_id LIMIT ${page.take}
    `;
    const batch = rows.slice(0, page.limit);
    const cards = new Map(
      (includeOpening
        ? await this.openings.matchingCards(
            tx,
            batch.map(({ id }) => id),
          )
        : []
      ).map((card) => [card.id, card]),
    );
    const items = batch.flatMap(({ id, score, state }) => {
      const opening = cards.get(id);
      return !includeOpening || opening
        ? [
            {
              openingId: id,
              ...(opening && { opening }),
              score: score === null ? null : score / 100,
              state,
            },
          ]
        : [];
    });
    const last = batch.at(-1);
    return {
      items,
      next:
        rows.length > page.limit && last
          ? encodeCursor(scope, {
              id: last.id,
              score: last.score ?? -1,
              snapshot,
              version: this.version,
            })
          : null,
    };
  }

  async studentMatch(tx: Tx, userId: string, openingId: string) {
    const opening = await this.openings.matchingOpening(tx, openingId);
    if (!opening) throw new NotFoundException("Opening not found");
    const profile = await this.profiles.matchingProfile(tx, { userId });
    const state = eligibility(opening, profile);
    if (state === "ineligible")
      throw new NotFoundException("Opening not found");
    const result =
      profile && state === "eligible"
        ? await tx.matchResult.findFirst({
            where: {
              openingId,
              studentProfileId: profile.id,
              scoreVersion: this.version,
            },
            select: { score: true, mustCoverage: true, breakdown: true },
          })
        : null;
    return this.studentView(openingId, state === "complete_profile", result);
  }

  private studentView(
    openingId: string,
    incomplete: boolean,
    result: Rating | null,
  ) {
    return {
      openingId,
      scoreVersion: this.version,
      state: result ? "scored" : incomplete ? "complete_profile" : "pending",
      score: result ? result.score / 100 : null,
      mustCoverage: result ? result.mustCoverage / 100 : null,
      breakdown: result ? breakdownSchema.parse(result.breakdown) : [],
    };
  }

  async ranking(
    tx: Tx,
    userId: string,
    openingId: string,
    query: z.infer<typeof rankQuery>,
  ) {
    const opening = await this.openings.matchingOpening(tx, openingId, userId);
    if (!opening) throw new NotFoundException("Opening not found");
    let cursor: z.infer<typeof rankCursor> | undefined;
    if (query.cursor) {
      try {
        cursor = rankCursor.parse(
          JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8")),
        );
      } catch {
        throw new BadRequestException("Invalid ranking cursor");
      }
      if (cursor.openingId !== openingId || cursor.version !== this.version)
        throw new BadRequestException(
          "Ranking changed. Reload the first page.",
        );
    }
    await tx.$queryRaw`SELECT set_config('scoutly.discovery_scope', ${this.config.RECRUITER_SCOPE}, true)`;
    const select = { id: true, score: true, mustCoverage: true } as const;
    const args = {
      where: {
        openingId,
        scoreVersion: this.version,
        mustCoverage: { gt: 0 },
        ...(cursor
          ? {
              OR: [
                { score: { lt: cursor.score } },
                { score: cursor.score, id: { gt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ score: "desc" }, { id: "asc" }],
      take: query.limit + 1,
    } satisfies Prisma.MatchResultFindManyArgs;
    const rows = opening.blindFirst
      ? (await tx.matchResult.findMany({ ...args, select })).map((row) => ({
          ...row,
          handle: null,
          college: null,
        }))
      : (
          await tx.matchResult.findMany({
            ...args,
            select: {
              ...select,
              studentProfile: {
                select: { handle: true, college: { select: { name: true } } },
              },
            },
          })
        ).map(({ studentProfile, ...row }) => ({
          ...row,
          handle: studentProfile.handle,
          college: studentProfile.college.name,
        }));
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      scoreVersion: this.version,
      blindFirst: opening.blindFirst,
      items: page.map((row) => ({
        id: row.id,
        score: row.score / 100,
        mustCoverage: row.mustCoverage / 100,
        handle: row.handle,
        college: row.college,
      })),
      nextCursor:
        last && rows.length > query.limit
          ? Buffer.from(
              JSON.stringify({
                openingId,
                version: this.version,
                score: last.score,
                id: last.id,
              }),
            ).toString("base64url")
          : null,
    };
  }
}
