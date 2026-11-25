import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const port = z.coerce.number().int().min(1).max(65535);
const envSchema = z.object({
  API_PORT: port.default(3001),
  DATABASE_URL: z
    .url({ protocol: /^postgres(?:ql)?$/ })
    .default("postgresql://scoutly:scoutly-dev@127.0.0.1:15432/scoutly"),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).default("redis://127.0.0.1:6380"),
  S3_ENDPOINT: z.httpUrl().default("http://127.0.0.1:9000"),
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
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  return envSchema.parse(process.env);
}
