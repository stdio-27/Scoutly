import { afterEach, expect, test, vi } from "vitest";
import { loadConfig } from "../dist/config.js";

afterEach(() => vi.unstubAllEnvs());

test("production requires an HTTPS authentication origin", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("AUTH_SECRET", "synthetic-config-test-key-used-only-in-vitest");
  vi.stubEnv("AUTH_ORIGIN", "http://scoutly.example");
  expect(() => loadConfig()).toThrow(/HTTPS AUTH_ORIGIN/);
  vi.stubEnv("AUTH_ORIGIN", "https://scoutly.example");
  expect(loadConfig().AUTH_ORIGIN).toBe("https://scoutly.example");
});
