import { ServiceUnavailableException } from "@nestjs/common";
import Redis, { type RedisOptions } from "ioredis";
import { currentTelemetry } from "./telemetry";

export function redisProtectionUnavailable(): never {
  throw new ServiceUnavailableException(
    "Request protection is temporarily unavailable.",
  );
}

export function createRedis(url: string, options: RedisOptions = {}) {
  const connection = new Redis(url, options);
  connection.on("error", () => currentTelemetry()?.redisFailure());
  return connection;
}

export function watchQueue<
  T extends { on(event: "error", callback: () => void): unknown },
>(queue: T) {
  queue.on("error", () => currentTelemetry()?.failure("worker_runtime"));
  return queue;
}
