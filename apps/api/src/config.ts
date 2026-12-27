import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";
import {
  contactKeyId,
  developmentContactKey,
} from "./modules/contacts/contact-encryption";

const port = z.coerce.number().int().min(1).max(65535);
const localAuthSecret =
  "scoutly-unsigned-development-secret-change-in-production";
const httpUrl = z.url({ protocol: /^https?$/ });
function urlPassword(url: string | undefined) {
  const password = url && URL.parse(url)?.password;
  if (!password) return undefined;
  try {
    return decodeURIComponent(password);
  } catch {
    return password;
  }
}
const keyHex = z
  .string()
  .regex(/^[a-f0-9]{64}$/i)
  .transform((key) => key.toLowerCase());
const retiredContactKeys = z
  .string()
  .default("[]")
  .transform((input, ctx) => {
    try {
      const parsed = z.array(keyHex).safeParse(JSON.parse(input));
      if (parsed.success) return parsed.data;
    } catch {
      // Report only the expected format, without including secret material.
    }
    ctx.addIssue({
      code: "custom",
      message: "Expected a JSON array of 32-byte hex keys",
    });
    return z.NEVER;
  });
const envSchema = z.object({
  NODE_ENV: z.string().optional(),
  SENTRY_DSN: z
    .url({ protocol: /^https$/ })
    .refine((value) => {
      const url = new URL(value);
      return (
        /^[a-z\d]+$/i.test(url.username) &&
        !url.password &&
        !url.search &&
        !url.hash &&
        /^(?:\/[\w.-]+)*\/\d+$/.test(url.pathname)
      );
    }, "Expected a Sentry HTTPS DSN")
    .optional(),
  AUTH_SECRET: z.string().min(32).default(localAuthSecret),
  AUTH_TERMS_VERSION: z
    .string()
    .regex(/^[\w.-]{1,40}$/)
    .default("1"),
  AUTH_PRIVACY_VERSION: z
    .string()
    .regex(/^[\w.-]{1,40}$/)
    .default("1"),
  PRIVACY_GRIEVANCE_EMAIL: z.email().default("privacy@example.test"),
  AUTH_ORIGIN: httpUrl
    .transform((url) => new URL(url).origin)
    .default("http://localhost:3000"),
  AUTH_PROXY_SECRET: z.string().min(32).optional(),
  AUTH_OTP_EMAIL_LIMIT: z.coerce.number().int().min(1).default(3),
  AUTH_OTP_IP_LIMIT: z.coerce.number().int().min(1).default(30),
  AUTH_REFRESH_GRACE_MS: z.coerce
    .number()
    .int()
    .min(100)
    .max(15000)
    .default(3000),
  SMTP_TLS: z.stringbool().default(false),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  API_PORT: port.default(3001),
  DATABASE_URL: z
    .url({ protocol: /^postgres(?:ql)?$/ })
    .default(
      "postgresql://scoutly_app:scoutly-app-dev@127.0.0.1:15432/scoutly",
    ),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).default("redis://127.0.0.1:6380"),
  OPENING_MAX_RESPONSE_DEADLINE_DAYS: z.coerce
    .number()
    .int()
    .min(1)
    .default(90),
  RECRUITER_SCOPE: z.enum(["all", "opted_in"]).default("all"),
  MATCH_PROVEN_WEIGHT: z.coerce.number().min(0).max(1).default(1),
  MATCH_CLAIMED_WEIGHT: z.coerce.number().min(0).max(1).default(0.4),
  MATCH_NICE_BONUS_POINTS: z.coerce.number().min(0).max(100).default(5),
  MATCH_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(50),
  MATCH_SWEEP_INTERVAL_MS: z.coerce.number().int().min(1000).default(5000),
  MATCH_LIST_SNAPSHOT_MINUTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(60)
    .default(10),
  PROJECT_SKILL_LIMIT: z.coerce.number().int().min(1).max(100).default(12),
  APPLICATION_OPEN_LIMIT: z.coerce.number().int().min(1).default(3),
  APPLICATION_MIN_MUST_COVERAGE: z.coerce.number().min(0).max(1).default(0.5),
  APPLICATION_SWEEP_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .default(15000),
  CONTACT_ENCRYPTION_KEY: keyHex.optional(),
  CONTACT_ENCRYPTION_RETIRED_KEYS: retiredContactKeys,
  CONTACT_ENCRYPTION_LEGACY_KEY_ID: z
    .string()
    .regex(/^[a-f0-9]{32}$/)
    .optional(),
  CONTACT_INVITES_PER_DAY: z.coerce.number().int().min(1).default(20),
  CONTACT_OUTREACH_PER_DAY: z.coerce.number().int().min(1).default(5),
  CONTACT_EXPIRY_HOURS: z.coerce.number().int().min(1).default(168),
  CONTACT_REVEALS_PER_MINUTE: z.coerce.number().int().min(1).default(30),
  CONTACT_ACTIVITY_DAYS: z.coerce.number().int().min(1).default(30),
  CONTACT_SWEEP_INTERVAL_MS: z.coerce.number().int().min(1000).default(15000),
  NOTIFICATION_EMAILS_PER_DAY: z.coerce.number().int().min(1).default(20),
  OUTBOX_RETENTION_HOURS: z.coerce.number().int().min(1).default(168),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(8),
  ACCOUNT_PURGE_SWEEP_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .default(3600000),
  DISCOVERY_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).default(60),
  ROUTE_AUTH_PER_MINUTE: z.coerce.number().int().min(1).default(300),
  ROUTE_READS_PER_MINUTE: z.coerce.number().int().min(1).default(600),
  ROUTE_WRITES_PER_MINUTE: z.coerce.number().int().min(1).default(120),
  ROUTE_UPLOADS_PER_MINUTE: z.coerce.number().int().min(1).default(120),
  ROUTE_PRIVACY_PER_MINUTE: z.coerce.number().int().min(1).default(10),
  LIST_MAX_PAGE_SIZE: z.coerce.number().int().min(1).max(250).default(100),
  SCOUTLY_QUEUE_NAME: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .default("scoutly"),
  PROJECT_UPLOAD_LIMIT: z.coerce.number().int().min(1).default(6),
  STUDENT_UPLOAD_LIMIT: z.coerce.number().int().min(1).default(40),
  IMAGE_MAX_DIMENSION: z.coerce.number().int().min(256).max(8192).default(4096),
  S3_FORCE_PATH_STYLE: z.stringbool().default(true),
  GITHUB_CLIENT_ID: z.string().min(1).optional(),
  GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
  GITHUB_SERVER_TOKEN: z.string().min(1).optional(),
  GITHUB_TEST_ORIGIN: httpUrl
    .refine((value) => {
      const url = new URL(value);
      return url.origin === value && url.hostname === "127.0.0.1";
    }, "Expected a loopback origin")
    .optional(),
  S3_ENDPOINT: httpUrl.default("http://127.0.0.1:9000"),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_BUCKET: z.string().min(1).default("scoutly"),
  S3_ACCESS_KEY_ID: z.string().min(1).default("scoutly-local"),
  S3_SECRET_ACCESS_KEY: z.string().min(1).default("scoutly-local-secret"),
  SMTP_HOST: z.string().min(1).default("127.0.0.1"),
  SMTP_PORT: port.default(1025),
  MAIL_FROM: z.email().default("scoutly@example.test"),
});

export function loadConfig() {
  const envFile = resolve(__dirname, "../../../.env");
  const isolatedTest =
    process.env.NODE_ENV === "test" &&
    process.env.SCOUTLY_E2E_ISOLATED_CONFIG === "1";
  const fileEnv =
    !isolatedTest && existsSync(envFile)
      ? parseEnv(readFileSync(envFile, "utf8"))
      : {};
  const env = { ...fileEnv, ...process.env };
  if (
    env.NODE_ENV === "production" &&
    Object.keys(env).some(
      (key) =>
        env[key] !== undefined &&
        (key === "GITHUB_TEST_ORIGIN" ||
          key.startsWith("SCOUTLY_E2E_") ||
          key === "SEED_ALLOW" ||
          key === "SEED_DATABASE_URL" ||
          key === "RUN_STORAGE_TESTS"),
    )
  )
    throw new Error("Test and demo configuration is forbidden in production");
  const config = envSchema.parse(env);
  if (config.MATCH_CLAIMED_WEIGHT > config.MATCH_PROVEN_WEIGHT)
    throw new Error("MATCH_CLAIMED_WEIGHT must not exceed MATCH_PROVEN_WEIGHT");
  if (
    config.NODE_ENV === "production" &&
    (config.AUTH_SECRET === localAuthSecret ||
      new URL(config.AUTH_ORIGIN).protocol !== "https:")
  ) {
    throw new Error(
      "Set a unique AUTH_SECRET and HTTPS AUTH_ORIGIN for production",
    );
  }
  if (config.NODE_ENV === "production" && !config.CONTACT_ENCRYPTION_KEY)
    throw new Error("Set a dedicated CONTACT_ENCRYPTION_KEY for production");
  if (
    config.NODE_ENV === "production" &&
    config.PRIVACY_GRIEVANCE_EMAIL.toLowerCase().endsWith(".test")
  )
    throw new Error("Set a monitored PRIVACY_GRIEVANCE_EMAIL for production");
  const active =
    config.CONTACT_ENCRYPTION_KEY ?? developmentContactKey().toString("hex");
  const keys = [active, ...config.CONTACT_ENCRYPTION_RETIRED_KEYS];
  if (new Set(keys).size !== keys.length)
    throw new Error("Contact encryption keyring contains a duplicate key");
  if (
    config.CONTACT_ENCRYPTION_LEGACY_KEY_ID &&
    !keys.some(
      (key) =>
        contactKeyId(Buffer.from(key, "hex")) ===
        config.CONTACT_ENCRYPTION_LEGACY_KEY_ID,
    )
  )
    throw new Error(
      "CONTACT_ENCRYPTION_LEGACY_KEY_ID must refer to a configured key",
    );
  if (config.NODE_ENV === "production") {
    const otherSecrets = [
      config.AUTH_SECRET,
      config.AUTH_PROXY_SECRET,
      config.SMTP_PASSWORD,
      config.GITHUB_CLIENT_SECRET,
      config.GITHUB_SERVER_TOKEN,
      config.S3_SECRET_ACCESS_KEY,
      env.POSTGRES_PASSWORD,
      env.MINIO_ROOT_PASSWORD,
      developmentContactKey().toString("hex"),
      ...[config.DATABASE_URL, config.REDIS_URL, env.DATABASE_ADMIN_URL].map(
        urlPassword,
      ),
    ];
    if (
      keys.some((key) => {
        const bytes = Buffer.from(key, "hex");
        return otherSecrets.some(
          (secret) =>
            secret &&
            (secret.toLowerCase() === key ||
              secret
                .replaceAll("+", "-")
                .replaceAll("/", "_")
                .replace(/=+$/, "") === bytes.toString("base64url") ||
              Buffer.from(secret).equals(bytes)),
        );
      })
    )
      throw new Error(
        "Contact encryption keys must be dedicated and cannot reuse another configured secret",
      );
  }
  return config;
}
