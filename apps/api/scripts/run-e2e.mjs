import { execFileSync, spawn, execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { startGitHubMock } from "./e2e-github-mock.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const api = new URL("../", import.meta.url);
const web = new URL("../../web/", import.meta.url);
const worker = new URL("../../worker/", import.meta.url);
const rootRequire = createRequire(
  new URL("../../../package.json", import.meta.url),
);
const webRequire = createRequire(new URL("package.json", web));
const database = "scoutly_e2e_" + randomUUID().replaceAll("-", "");
const admin = new pg.Client({
  connectionString: "postgresql://scoutly:scoutly-dev@127.0.0.1:15432/scoutly",
});
const webOrigin = "http://127.0.0.1:3310";
const apiOrigin = "http://127.0.0.1:3311";
const env = {
  ...process.env,
  NODE_ENV: "test",
  SENTRY_DSN: "",
  API_PORT: "3311",
  API_BASE_URL: apiOrigin,
  AUTH_ORIGIN: webOrigin,
  AUTH_SECRET: randomUUID() + randomUUID(),
  DATABASE_URL:
    "postgresql://scoutly_app:scoutly-app-dev@127.0.0.1:15432/" + database,
  DATABASE_ADMIN_URL:
    "postgresql://scoutly:scoutly-dev@127.0.0.1:15432/" + database,
  REDIS_URL: "redis://127.0.0.1:6380",
  SCOUTLY_QUEUE_NAME: database.replaceAll("_", "-"),
  S3_ENDPOINT: "http://127.0.0.1:9000",
  S3_BUCKET: "scoutly",
  S3_ACCESS_KEY_ID: "scoutly-local",
  S3_SECRET_ACCESS_KEY: "scoutly-local-secret",
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: "1025",
  SMTP_TLS: "false",
  SCOUTLY_E2E_WEB: webOrigin,
  SCOUTLY_E2E_API: apiOrigin,
  GITHUB_CLIENT_ID: "e2e-fixture",
  GITHUB_CLIENT_SECRET: "e2e-fixture",
  GITHUB_SERVER_TOKEN: "e2e-fixture",
};
for (const name of [
  "SENTRY_DSN",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "AUTH_PROXY_SECRET",
])
  delete env[name];

function build(command) {
  execSync(command, { cwd: root, env, stdio: "inherit" });
}

const children = [];
function start(cwd, args, childEnv) {
  const processHandle = spawn(process.execPath, args, {
    cwd,
    env: childEnv,
    stdio: "inherit",
  });
  const exited = new Promise((resolve) => {
    processHandle.once("exit", (code) => resolve(code ?? 1));
    processHandle.once("error", (error) => {
      console.error(error.message);
      resolve(1);
    });
  });
  children.push({ processHandle, exited });
  return exited;
}

async function ready(url) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(1000),
    }).catch(() => null);
    if (response?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("Test service did not become ready at " + url);
}

let created = false;
let github;
try {
  await admin.connect();
  await admin.query(`CREATE DATABASE "${database}" TEMPLATE template0`);
  created = true;
  await ready("http://127.0.0.1:8025/api/v1/messages");
  await ready("http://127.0.0.1:9000/minio/health/ready");
  github = await startGitHubMock();
  env.GITHUB_TEST_ORIGIN = github.origin;
  if (env.SCOUTLY_E2E_SKIP_BUILD !== "1") {
    build("pnpm --filter @scoutly/shared build");
    build("pnpm --filter @scoutly/api build");
    build("pnpm --filter @scoutly/worker build");
    build("pnpm --filter @scoutly/web build");
  }
  execFileSync(process.execPath, ["scripts/configure-local-db.mjs"], {
    cwd: api,
    env,
    stdio: "inherit",
  });
  execFileSync(process.execPath, ["scripts/configure-project-storage.mjs"], {
    cwd: api,
    env,
    stdio: "inherit",
  });
  const runtimeEnv = { ...env };
  delete runtimeEnv.DATABASE_ADMIN_URL;
  const serviceExited = [
    start(api, ["dist/main.js"], runtimeEnv),
    start(worker, ["dist/main.js"], runtimeEnv),
    start(
      web,
      [
        webRequire.resolve("next/dist/bin/next"),
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        "3310",
      ],
      { ...runtimeEnv, NODE_ENV: "production" },
    ),
  ].map((exit, i) =>
    exit.then(() => {
      throw new Error(["API", "worker", "web"][i] + " exited");
    }),
  );
  const play = async () => {
    await Promise.all([
      ready(apiOrigin + "/health"),
      ready(webOrigin + "/login"),
    ]);
    return start(
      root,
      [
        rootRequire.resolve("@playwright/test/cli"),
        "test",
        ...process.argv.slice(2),
      ],
      env,
    );
  };
  process.exitCode = await Promise.race([play(), ...serviceExited]);
} finally {
  for (const { processHandle } of children) processHandle.kill();
  await Promise.all(children.map(({ exited }) => exited));
  github?.close();
  try {
    if (created) await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
  } finally {
    await admin.end();
  }
}
