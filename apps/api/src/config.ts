import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";

const port = z.coerce.number().int().min(1).max(65535);
const localAuthSecret =
  "scoutly-unsigned-development-secret-change-in-production";
const httpUrl = z.url({ protocol: /^https?$/ });
const envSchema = z.object({
  NODE_ENV: z.string().optional(),
  AUTH_SECRET: z.string().min(32).default(localAuthSecret),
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
  PROJECT_SKILL_LIMIT: z.coerce.number().int().min(1).max(100).default(12),
  APPLICATION_OPEN_LIMIT: z.coerce.number().int().min(1).default(3),
  APPLICATION_MIN_MUST_COVERAGE: z.coerce.number().min(0).max(1).default(0.5),
  APPLICATION_SWEEP_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .default(15000),
  DISCOVERY_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).default(60),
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
  const fileEnv = existsSync(envFile)
    ? parseEnv(readFileSync(envFile, "utf8"))
    : {};
  const config = envSchema.parse({ ...fileEnv, ...process.env });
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
  return config;
}
