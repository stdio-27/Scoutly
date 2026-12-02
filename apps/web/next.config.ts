import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import type { NextConfig } from "next";

const envFile = resolve(process.cwd(), "../../.env");
if (process.env.API_BASE_URL === undefined && existsSync(envFile)) {
  const { API_BASE_URL } = parseEnv(readFileSync(envFile, "utf8"));
  if (API_BASE_URL !== undefined) process.env.API_BASE_URL = API_BASE_URL;
}

const config: NextConfig = {
  transpilePackages: ["@scoutly/shared"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          ...(process.env.NODE_ENV === "production"
            ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]
            : []),
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
          },
        ],
      },
    ];
  },
};
export default config;
