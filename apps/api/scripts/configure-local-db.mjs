import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import pg from "pg";

const envFile = new URL("../../../.env", import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const localAdmin = "postgresql://scoutly:scoutly-dev@127.0.0.1:15432/scoutly";
const localRuntime =
  "postgresql://scoutly_app:scoutly-app-dev@127.0.0.1:15432/scoutly";
const adminUrl = new URL(process.env.DATABASE_ADMIN_URL ?? localAdmin);
const runtimeUrl = new URL(process.env.DATABASE_URL ?? localRuntime);
const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);

if (
  !loopback.has(adminUrl.hostname) ||
  !new Set(["postgres:", "postgresql:"]).has(adminUrl.protocol) ||
  adminUrl.protocol !== runtimeUrl.protocol ||
  adminUrl.hostname !== runtimeUrl.hostname ||
  adminUrl.port !== runtimeUrl.port ||
  adminUrl.pathname !== runtimeUrl.pathname ||
  runtimeUrl.username !== "scoutly_app" ||
  !runtimeUrl.password
) {
  throw new Error(
    "Use matching local admin and scoutly_app URLs with a runtime password",
  );
}

const prismaCli = createRequire(import.meta.url).resolve(
  "prisma/build/index.js",
);
execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
  cwd: new URL("../", import.meta.url),
  env: { ...process.env, DATABASE_ADMIN_URL: adminUrl.href },
  stdio: "inherit",
});

const admin = new pg.Client({ connectionString: adminUrl.href });
await admin.connect();
try {
  const { rows } = await admin.query(
    "SELECT pg_catalog.format('ALTER ROLE scoutly_app PASSWORD %L', $1::text) AS sql",
    [decodeURIComponent(runtimeUrl.password)],
  );
  await admin.query(rows[0].sql);
} finally {
  await admin.end();
}
