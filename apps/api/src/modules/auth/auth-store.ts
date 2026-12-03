import {
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import { createRedis } from "../../security/safe-redis";
import { loadConfig } from "../../config";
import {
  requestContextSchema,
  type RequestContext,
} from "../../database/request-context";

export type SignInIntent = "login" | "student" | "recruiter";
export const SESSION_SECONDS = 7 * 24 * 60 * 60;

const issueChallenge = `
for i = 1, 2 do
  if tonumber(redis.call('GET', KEYS[i]) or '0') >= tonumber(ARGV[i]) then return 0 end
end
if redis.call('SISMEMBER', KEYS[4], ARGV[6]) == 1 then return -1 end
redis.call('SADD', KEYS[4], ARGV[6])
redis.call('EXPIRE', KEYS[4], 600)
for i = 1, 2 do
  if redis.call('INCR', KEYS[i]) == 1 then redis.call('EXPIRE', KEYS[i], 600) end
end
redis.call('DEL', KEYS[3])
redis.call('HSET', KEYS[3], 'nonce', ARGV[3], 'hash', ARGV[4], 'intent', ARGV[5], 'attempts', 0, 'age_declared', ARGV[7])
redis.call('EXPIRE', KEYS[3], 600)
return 1
`;

const takeAttempt = `
if redis.call('HGET', KEYS[1], 'nonce') ~= ARGV[1] then return false end
local attempts = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
if ARGV[2] == 'yes' or attempts >= 5 then
  local intent = redis.call('HGET', KEYS[1], 'intent')
  local age_declared = redis.call('HGET', KEYS[1], 'age_declared') or 'no'
  redis.call('DEL', KEYS[1])
  if ARGV[2] == 'yes' and attempts <= 5 then return {intent, age_declared} end
end
return false
`;

const rotateRefresh = `
local current = redis.call('HGET', KEYS[1], 'current')
if not current then return {'invalid'} end
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
if current == ARGV[1] then
  local last = tonumber(redis.call('HGET', KEYS[1], 'rotated') or '0')
  if now - last < tonumber(ARGV[3]) then return {'grace'} end
  redis.call('HSET', KEYS[1], 'used:' .. current, now, 'current', ARGV[2], 'rotated', now)
  return {'rotated', redis.call('HGET', KEYS[1], 'identity'), tostring(redis.call('TTL', KEYS[1]))}
end
local used = redis.call('HGET', KEYS[1], 'used:' .. ARGV[1])
if not used then return {'invalid'} end
if now - tonumber(used) < tonumber(ARGV[3]) then return {'grace'} end
redis.call('DEL', KEYS[1])
return {'reuse'}
`;

const revokeRefresh = `
if redis.call('HGET', KEYS[1], 'current') == ARGV[1]
  or redis.call('HEXISTS', KEYS[1], 'used:' .. ARGV[1]) == 1
then redis.call('DEL', KEYS[1]) end
`;

const opaqueId = () => randomBytes(32).toString("base64url");
const tokenPattern = /^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/;

@Injectable()
export class AuthStore implements OnModuleDestroy {
  private readonly config = loadConfig();
  private readonly redis = createRedis(this.config.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 3000,
    commandTimeout: 3000,
  });

  private digest(purpose: string, value: string) {
    return createHmac("sha256", this.config.AUTH_SECRET)
      .update(purpose + "\0" + value)
      .digest("hex");
  }

  private challengeKey(email: string) {
    return "scoutly:auth:otp:" + this.digest("address", email);
  }

  private sessionKey(id: string) {
    return "scoutly:auth:session:" + id;
  }

  async issue(
    email: string,
    ip: string,
    intent: SignInIntent,
    ageDeclared: boolean,
  ) {
    const key = this.challengeKey(email);
    for (let attempt = 0; attempt < 8; attempt++) {
      const nonce = opaqueId();
      const code = String(randomInt(1_000_000)).padStart(6, "0");
      const sent = await this.redis.eval(
        issueChallenge,
        4,
        "scoutly:auth:limit:email:" + this.digest("address", email),
        "scoutly:auth:limit:ip:" + this.digest("ip", ip),
        key,
        key + ":issued",
        this.config.AUTH_OTP_EMAIL_LIMIT,
        this.config.AUTH_OTP_IP_LIMIT,
        nonce,
        this.digest("otp", nonce + code),
        intent,
        this.digest("previous-code", key + code),
        ageDeclared ? "yes" : "no",
      );
      if (sent !== -1) return sent === 1 ? code : null;
    }
    return null;
  }

  async verify(email: string, code: string) {
    const key = this.challengeKey(email);
    const [nonce, hash] = await this.redis.hmget(key, "nonce", "hash");
    if (!nonce || !hash) return null;
    const supplied = Buffer.from(this.digest("otp", nonce + code), "hex");
    const matches = timingSafeEqual(supplied, Buffer.from(hash, "hex"));
    const result = (await this.redis.eval(
      takeAttempt,
      1,
      key,
      nonce,
      matches ? "yes" : "no",
    )) as [SignInIntent, "yes" | "no"] | null;
    return result
      ? { intent: result[0], ageDeclared: result[1] === "yes" }
      : null;
  }

  async createSession(identity: RequestContext) {
    const id = opaqueId();
    const refreshToken = id + "." + opaqueId();
    await this.redis
      .multi()
      .hset(
        this.sessionKey(id),
        "current",
        this.digest("refresh", refreshToken),
        "identity",
        JSON.stringify(identity),
      )
      .expire(this.sessionKey(id), SESSION_SECONDS)
      .exec();
    return { id, refreshToken, seconds: SESSION_SECONDS, identity };
  }

  async isActive(id: string) {
    return (await this.redis.hexists(this.sessionKey(id), "current")) === 1;
  }

  async refresh(token: string) {
    const id = tokenPattern.exec(token)?.[1];
    if (!id) return { status: "invalid" as const };
    const refreshToken = id + "." + opaqueId();
    const result = (await this.redis.eval(
      rotateRefresh,
      1,
      this.sessionKey(id),
      this.digest("refresh", token),
      this.digest("refresh", refreshToken),
      this.config.AUTH_REFRESH_GRACE_MS,
    )) as string[];
    if (result[0] === "grace") return { status: "grace" as const };
    if (result[0] !== "rotated") return { status: "invalid" as const };
    return {
      status: "rotated" as const,
      id,
      refreshToken,
      seconds: Math.max(1, Number(result[2])),
      identity: requestContextSchema.parse(JSON.parse(result[1])),
    };
  }

  async revoke(token: string) {
    const id = tokenPattern.exec(token)?.[1];
    if (id)
      await this.redis.eval(
        revokeRefresh,
        1,
        this.sessionKey(id),
        this.digest("refresh", token),
      );
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }
}
