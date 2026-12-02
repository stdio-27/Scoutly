import { afterEach, expect, test, vi } from "vitest";
import { loadConfig } from "../dist/config.js";

afterEach(() => vi.unstubAllEnvs());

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
