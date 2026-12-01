import { createHmac } from "node:crypto";
import {
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
  type OnModuleDestroy,
} from "@nestjs/common";
import Redis from "ioredis";
import { loadConfig } from "../config";

const hit = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], 60) end
return {count, redis.call('TTL', KEYS[1])}
`;

export function routeClass(path: string, method: string) {
  path = path.toLowerCase();
  if (path === "/health" || path === "/health/") return null;
  if (path.startsWith("/auth/")) return "auth";
  if (path.startsWith("/me/privacy/")) return "privacy";
  if (/^\/me\/projects\/[^/]+\/uploads(?:\/|$)/.test(path)) return "uploads";
  return method === "GET" || method === "HEAD" ? "reads" : "writes";
}

@Injectable()
export class RouteLimits implements OnModuleDestroy {
  private readonly config = loadConfig();
  private readonly redis = new Redis(this.config.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 3000,
    commandTimeout: 3000,
  });

  async enforce(
    path: string,
    method: string,
    actor: string,
    retryAfter: (seconds: number) => void,
  ) {
    const category = routeClass(path, method);
    if (!category) return;
    const limits = {
      auth: this.config.ROUTE_AUTH_PER_MINUTE,
      privacy: this.config.ROUTE_PRIVACY_PER_MINUTE,
      uploads: this.config.ROUTE_UPLOADS_PER_MINUTE,
      reads: this.config.ROUTE_READS_PER_MINUTE,
      writes: this.config.ROUTE_WRITES_PER_MINUTE,
    };
    const hash = createHmac("sha256", this.config.AUTH_SECRET)
      .update("route-limit\0" + actor)
      .digest("hex");
    let count: number;
    let ttl: number;
    try {
      [count, ttl] = (await this.redis.eval(
        hit,
        1,
        "scoutly:route:" + category + ":" + hash,
      )) as [number, number];
    } catch {
      throw new ServiceUnavailableException(
        "Request protection is temporarily unavailable.",
      );
    }
    if (count > limits[category]) {
      retryAfter(Math.max(1, ttl));
      throw new HttpException(
        "Request limit reached. Try again shortly.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }
}
