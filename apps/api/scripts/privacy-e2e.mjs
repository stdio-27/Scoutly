import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const vitest = join(
  dirname(require.resolve("vitest/package.json")),
  "vitest.mjs",
);
const cases = [
  "deleted students disappear from recruiter reads",
  "data export is scoped, and deletion disables access",
  "blocking a recruiter closes access",
  "a policy version bump gates an existing session",
  "contact reveal denial is identical",
];
const result = spawnSync(
  process.execPath,
  [
    vitest,
    "run",
    "--dir",
    "integration",
    "--hookTimeout",
    "60000",
    "-t",
    cases.join("|"),
  ],
  { stdio: "inherit", env: { ...process.env, RUN_STORAGE_TESTS: "1" } },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
