import { Prisma } from "../../generated/prisma/client";
import type { DiscoveryQuery } from "./discovery-input";

export function discoverySearchQuery(input: DiscoveryQuery) {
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

  return Prisma.sql`
    WITH ranked AS (
      SELECT p.profile_id AS id, p.handle, p.headline, p.department, p.graduation_year AS "graduationYear",
        jsonb_build_object('id', c.id, 'name', c.name) AS college, p.skill_names AS skills,
        p.top_projects AS projects, ${score} AS score
      FROM public.discovery_profiles p JOIN public.colleges c ON c.id = p.college_id ${where}
    )
    SELECT * FROM ranked ${after} ORDER BY score DESC, id ASC LIMIT ${input.limit + 1}
  `;
}
