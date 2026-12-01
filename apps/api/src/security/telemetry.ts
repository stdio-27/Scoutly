import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { LoggerService } from "@nestjs/common";
import { routeClass } from "./http-route-class";

type Component = "api" | "worker";
type Level = "debug" | "info" | "warn" | "error";
type Failure = "startup_failure" | "job_failure" | "worker_runtime";
type JobName = string | undefined;
type EventInput = {
  event:
    | "http_request"
    | "framework"
    | "outbox_dead_letter"
    | "redis_failure"
    | "worker_ready"
    | Failure;
  level: Level;
  requestId?: string;
  method?: string;
  category?: string;
  status?: number;
  durationMs?: number;
  outboxId?: string;
  job?: string;
};

const ids = new AsyncLocalStorage<string>();
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const deadLetter =
  /^Contact outbox event entered dead-letter state: ([0-9a-f-]{36})$/;
const methods = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
]);
const jobs = new Set([
  "github.import",
  "admin.mail",
  "matching.sweep",
  "application.sweep",
  "application.expire",
  "contact.sweep",
  "contact.event",
  "contact.expire",
  "notification.deliver",
  "privacy.sweep",
]);

export const withRequestId = <T>(id: string, action: () => T) =>
  ids.run(id, action);

export class Telemetry implements LoggerService {
  private readonly pending = new Set<Promise<void>>();
  private readonly endpoint: URL | undefined;

  constructor(
    private readonly component: Component,
    private readonly dsn?: string,
    private readonly write: (line: string) => void = (line) => {
      process.stdout.write(line + "\n");
    },
    private readonly send: typeof fetch = fetch,
  ) {
    if (dsn) {
      const url = new URL(dsn);
      const parts = url.pathname.split("/");
      const project = parts.pop();
      this.endpoint = new URL(
        parts.join("/") + "/api/" + project + "/envelope/",
        url.origin,
      );
    }
  }

  private emit(input: EventInput, report = false) {
    const id = input.requestId ?? ids.getStore();
    const requestId = id && uuid.test(id) ? id : undefined;
    const recorded = {
      ...input,
      requestId,
      component: this.component,
      time: new Date().toISOString(),
    };
    this.write(JSON.stringify(recorded));
    if (!report || !this.endpoint || this.pending.size >= 16) return;
    const eventId = randomUUID().replaceAll("-", "");
    const envelope =
      [
        JSON.stringify({
          event_id: eventId,
          dsn: this.dsn,
          sent_at: recorded.time,
        }),
        JSON.stringify({ type: "event" }),
        JSON.stringify({
          event_id: eventId,
          timestamp: recorded.time,
          platform: "node",
          level: "error",
          message: "Scoutly " + input.event,
          fingerprint: [
            this.component,
            input.event,
            input.category ?? input.job ?? "general",
          ],
          tags: {
            component: this.component,
            category: input.category,
            status: input.status?.toString(),
            job: input.job,
          },
          extra: { request_id: requestId },
        }),
      ].join("\n") + "\n";
    const task = this.send(this.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-sentry-envelope" },
      body: envelope,
      signal: AbortSignal.timeout(3000),
      redirect: "error",
    })
      .then(async (response) => {
        await response.body?.cancel();
      })
      .catch(() => {});
    this.pending.add(task);
    void task.finally(() => this.pending.delete(task));
  }

  http(
    requestId: string,
    method: string,
    path: string,
    status: number,
    durationMs: number,
  ) {
    this.emit(
      {
        event: "http_request",
        level: status >= 500 ? "error" : "info",
        requestId,
        method: methods.has(method) ? method : "OTHER",
        category: routeClass(path, method) ?? "health",
        status,
        durationMs: Math.round(durationMs),
      },
      status >= 500,
    );
  }

  failure(event: Failure, job?: JobName) {
    this.emit(
      { event, level: "error", job: job && jobs.has(job) ? job : undefined },
      true,
    );
  }

  ready() {
    this.emit({ event: "worker_ready", level: "info" });
  }
  redisFailure() {
    this.emit({ event: "redis_failure", level: "warn" });
  }
  log() {
    this.emit({ event: "framework", level: "info" });
  }
  warn() {
    this.emit({ event: "framework", level: "warn" });
  }
  debug() {
    this.emit({ event: "framework", level: "debug" });
  }
  verbose() {
    this.emit({ event: "framework", level: "debug" });
  }
  fatal() {
    this.emit({ event: "framework", level: "error" });
  }
  error(message: unknown) {
    const outbox =
      typeof message === "string" ? deadLetter.exec(message)?.[1] : undefined;
    if (outbox && uuid.test(outbox))
      this.emit(
        { event: "outbox_dead_letter", level: "error", outboxId: outbox },
        true,
      );
    else this.emit({ event: "framework", level: "error" });
  }

  async flush() {
    await Promise.allSettled(this.pending);
  }
}

let running: Telemetry | undefined;

export function startTelemetry(component: Component, dsn?: string) {
  return (running = new Telemetry(component, dsn));
}

export function currentTelemetry() {
  return running;
}

export async function startupFailure(component: Component) {
  const telemetry = running ?? startTelemetry(component);
  telemetry.failure("startup_failure");
  await telemetry.flush();
  process.exitCode = 1;
}
