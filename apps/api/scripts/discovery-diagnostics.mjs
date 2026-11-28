import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { loadConfig } = require("../dist/config.js");
const { DatabaseService } = require("../dist/database/database.service.js");
const {
  parseDiscoveryQuery,
} = require("../dist/modules/discovery/discovery-input.js");
const {
  discoverySearchQuery,
} = require("../dist/modules/discovery/discovery-query.js");

const [userId, ...requested] = process.argv.slice(2);
if (!userId)
  throw new Error(
    "Supply the UUID of an approved recruiter in the configured database.",
  );
const config = loadConfig();
const database = new DatabaseService(config.DATABASE_URL);
const identity = { userId, role: "recruiter", collegeId: null };
const queries = requested.length
  ? requested
  : [
      "?q=geometry",
      "?q=geomtry",
      "?q=reliability&graduationYear=2028&department=engineering",
      "?hasProjects=false&limit=20",
    ];

try {
  await database.withRequestTransaction(identity, async (tx) => {
    const [context] = await tx.$queryRaw`
      SELECT current_user::text AS role, row_security_active('public.discovery_profiles'::regclass) AS rls
    `;
    if (context.role !== "scoutly_app" || !context.rls)
      throw new Error(
        "Diagnostics require scoutly_app with active row security.",
      );
    const recruiter = await tx.recruiter.findUnique({
      where: { userId },
      select: { approvalStatus: true, user: { select: { status: true } } },
    });
    if (
      recruiter?.approvalStatus !== "approved" ||
      recruiter.user.status !== "active"
    )
      throw new Error(
        "The diagnostic identity must be an active, approved recruiter.",
      );
    const searchColumn = await tx.$queryRaw`
      SELECT format_type(atttypid, atttypmod) AS type, attgenerated::text AS generated
      FROM pg_catalog.pg_attribute
      WHERE attrelid = 'public.discovery_profiles'::regclass AND attname = 'document'
    `;
    const indexes = await tx.$queryRaw`
      SELECT indexname, indexdef FROM pg_catalog.pg_indexes
      WHERE schemaname = 'public' AND tablename = 'discovery_profiles'
      ORDER BY indexname
    `;
    const operators = await tx.$queryRaw`
      SELECT o.oprname AS operator, o.oprcode::regprocedure::text AS function, p.proleakproof AS leakproof
      FROM pg_catalog.pg_operator o JOIN pg_catalog.pg_proc p ON p.oid = o.oprcode
      WHERE (o.oprname = '@@' AND o.oprleft = 'tsvector'::regtype AND o.oprright = 'tsquery'::regtype)
         OR (o.oprname = '<%' AND o.oprleft = 'text'::regtype AND o.oprright = 'text'::regtype)
    `;
    console.info("Discovery metadata", {
      context,
      searchColumn,
      indexes,
      operators,
    });
  });

  for (const query of queries) {
    const params = new URLSearchParams(query);
    const filters = Object.fromEntries(params);
    if (params.has("skills")) filters.skills = params.getAll("skills");
    const input = parseDiscoveryQuery(filters);
    await database.withRequestTransaction(identity, async (tx) => {
      await tx.$queryRaw`SELECT set_config('pg_trgm.word_similarity_threshold', '0.35', true), set_config('scoutly.discovery_scope', ${config.RECRUITER_SCOPE}, true)`;
      const result =
        await tx.$queryRaw`EXPLAIN (ANALYZE, BUFFERS) ${discoverySearchQuery(input)}`;
      console.info(
        "Discovery plan\n" + result.map((row) => row["QUERY PLAN"]).join("\n"),
      );
    });
  }
} finally {
  await database.onModuleDestroy();
}
