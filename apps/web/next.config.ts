import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import type { NextConfig } from "next";

const envFile = resolve(process.cwd(), "../../.env");
if (process.env.API_BASE_URL === undefined && existsSync(envFile)) {
  const { API_BASE_URL } = parseEnv(readFileSync(envFile, "utf8"));
  if (API_BASE_URL !== undefined) process.env.API_BASE_URL = API_BASE_URL;
}

const config: NextConfig = { transpilePackages: ["@scoutly/shared"] };
export default config;
