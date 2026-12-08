import { afterEach, expect, test, vi } from "vitest";
import { loadConfig } from "../dist/config.js";

afterEach(() => vi.unstubAllEnvs());

test.each([
  ["GITHUB_TEST_ORIGIN", "http://127.0.0.1:4100"],
  ["SCOUTLY_E2E_WEB", "http://127.0.0.1:3310"],
  ["SCOUTLY_E2E_API", "http://127.0.0.1:3311"],
  ["SCOUTLY_E2E_SKIP_BUILD", "1"],
  ["SCOUTLY_E2E_ISOLATED_CONFIG", "1"],
  ["SEED_ALLOW", "1"],
  ["SEED_DATABASE_URL", "postgresql://127.0.0.1/demo"],
  ["RUN_STORAGE_TESTS", "1"],
])("production startup rejects the %s test or demo setting", (key, value) => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv(key, value);
  expect(() => loadConfig()).toThrow(
    /Test and demo configuration is forbidden/,
  );
});

test("the isolated test configuration accepts a loopback GitHub origin", () => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SCOUTLY_E2E_ISOLATED_CONFIG", "1");
  vi.stubEnv("GITHUB_TEST_ORIGIN", "http://127.0.0.1:4100");
  expect(loadConfig().GITHUB_TEST_ORIGIN).toBe("http://127.0.0.1:4100");
  vi.stubEnv("GITHUB_TEST_ORIGIN", "https://github.example");
  expect(() => loadConfig()).toThrow(/Expected a loopback origin/);
});

test("production requires an HTTPS authentication origin", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("PRIVACY_GRIEVANCE_EMAIL", "privacy@scoutly.example");
  vi.stubEnv("AUTH_SECRET", "synthetic-config-test-key-used-only-in-vitest");
  vi.stubEnv("AUTH_ORIGIN", "http://scoutly.example");
  expect(() => loadConfig()).toThrow(/HTTPS AUTH_ORIGIN/);
  vi.stubEnv("AUTH_ORIGIN", "https://scoutly.example");
  vi.stubEnv("CONTACT_ENCRYPTION_KEY", "a".repeat(64));
  expect(loadConfig().AUTH_ORIGIN).toBe("https://scoutly.example");
});

test("production rejects missing contact keys and reuse of configured credentials", () => {
  const hex = "ab".repeat(32);
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("PRIVACY_GRIEVANCE_EMAIL", "privacy@scoutly.example");
  vi.stubEnv("AUTH_ORIGIN", "https://scoutly.example");
  vi.stubEnv("AUTH_SECRET", "independent-example-secret-for-config-test");
  vi.stubEnv("CONTACT_ENCRYPTION_KEY", undefined);
  expect(() => loadConfig()).toThrow(/dedicated CONTACT_ENCRYPTION_KEY/);
  vi.stubEnv("CONTACT_ENCRYPTION_KEY", hex);
  vi.stubEnv("AUTH_SECRET", hex.toUpperCase());
  expect(() => loadConfig()).toThrow(/cannot reuse/);
  vi.stubEnv("AUTH_SECRET", "independent-example-secret-for-config-test");
  vi.stubEnv("SMTP_PASSWORD", Buffer.from(hex, "hex").toString("base64"));
  expect(() => loadConfig()).toThrow(/cannot reuse/);
  vi.stubEnv("SMTP_PASSWORD", undefined);
  vi.stubEnv("CONTACT_ENCRYPTION_RETIRED_KEYS", JSON.stringify([hex]));
  expect(() => loadConfig()).toThrow(/duplicate key/);
  vi.stubEnv("CONTACT_ENCRYPTION_RETIRED_KEYS", "[]");
  vi.stubEnv("CONTACT_ENCRYPTION_LEGACY_KEY_ID", "0".repeat(32));
  expect(() => loadConfig()).toThrow(/must refer to a configured key/);
  vi.stubEnv("CONTACT_ENCRYPTION_LEGACY_KEY_ID", undefined);
  expect(loadConfig().CONTACT_ENCRYPTION_KEY).toBe(hex);
});
