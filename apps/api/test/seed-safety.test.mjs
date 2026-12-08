import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";

test.each([
  ["production", "1", []],
  ["production", "1", ["--reset"]],
  ["test", "", []],
  ["test", "", ["--reset"]],
])("the demo command rejects unsafe invocation %#", (mode, allow, args) => {
  const result = spawnSync(process.execPath, ["scripts/seed.mjs", ...args], {
    encoding: "utf8",
    timeout: 10000,
    env: {
      ...process.env,
      NODE_ENV: mode,
      SEED_ALLOW: allow,
      SEED_DATABASE_URL: "invalid",
      DATABASE_URL: "invalid",
    },
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    "Demo data requires SEED_ALLOW=1 outside production.",
  );
});
