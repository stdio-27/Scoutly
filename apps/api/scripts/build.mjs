import { spawn } from "node:child_process";
import { mkdir, rmdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { setTimeout as pause } from "node:timers/promises";

const require = createRequire(import.meta.url);
const lock = new URL("../node_modules/.scoutly-api-build", import.meta.url);
const deadline = Date.now() + 300000;

// Prisma regenerates a shared directory in place. Keep generation and its
// TypeScript consumer together when Turbo and package scripts overlap.
for (;;) {
  try {
    await mkdir(lock);
    break;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (Date.now() >= deadline)
      throw new Error(
        "API build lock timed out. Check for an interrupted API build.",
        { cause: error },
      );
    await pause(250);
  }
}

async function run(script, ...args) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [require.resolve(script), ...args], {
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (status, signal) => {
      if (status === 0) resolve();
      else reject(new Error(script + " exited with " + (signal ?? status)));
    });
  });
}

try {
  await run("prisma/build/index.js", "generate");
  await run("typescript/bin/tsc");
} finally {
  await rmdir(lock);
}
