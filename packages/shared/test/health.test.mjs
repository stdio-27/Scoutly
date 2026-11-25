import assert from "node:assert/strict";
import { test } from "vitest";
import { healthSchema } from "../dist/index.js";

test("health response requires the ok status", () => {
  assert.deepEqual(healthSchema.parse({ status: "ok" }), { status: "ok" });
  assert.equal(
    healthSchema.safeParse({ status: "unavailable" }).success,
    false,
  );
});
