import { AdminMailService, type AdminMailJob } from "@scoutly/api/admin-mail";
import { MatchingService } from "@scoutly/api/matching";
import { ApplicationJobsService } from "@scoutly/api/application-jobs";
import { ContactJobsService } from "@scoutly/api/contact-jobs";
import { PrivacyJobsService } from "@scoutly/api/privacy-jobs";
import {
  GitHubImportService,
  type ImportJob,
} from "@scoutly/api/github-import";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "@scoutly/api";
import { loadConfig } from "@scoutly/api/config";
import {
  DelayedError,
  type Job,
  Queue,
  UnrecoverableError,
  Worker,
} from "bullmq";
import Redis from "ioredis";
import { randomUUID } from "node:crypto";
import {
  startTelemetry,
  startupFailure,
  withRequestId,
} from "@scoutly/api/telemetry";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function publicJobError(error: unknown) {
  // BullMQ stores the failure details. Carry only its retry classification.
  if (error instanceof DelayedError) return new DelayedError();
  if (error instanceof UnrecoverableError)
    return new UnrecoverableError("Job cannot be retried");
  return new Error("Job failed");
}

async function main() {
  const config = loadConfig();
  const telemetry = startTelemetry("worker", config.SENTRY_DSN);
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: telemetry,
    abortOnError: false,
  });
  const connection = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: null,
  });
  connection.on("error", () => telemetry.redisFailure());
  const matching = app.get(MatchingService);
  const applications = app.get(ApplicationJobsService);
  const contacts = app.get(ContactJobsService);
  const privacy = app.get(PrivacyJobsService);
  const queue = new Queue(config.SCOUTLY_QUEUE_NAME, { connection });
  queue.on("error", () => telemetry.failure("worker_runtime"));
  await matching.activateVersion();
  await queue.upsertJobScheduler(
    "matching-sweep",
    { every: config.MATCH_SWEEP_INTERVAL_MS },
    {
      name: "matching.sweep",
      data: { version: matching.version },
      opts: {
        attempts: 4,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: true,
        removeOnFail: 20,
      },
    },
  );
  await queue.upsertJobScheduler(
    "applications-sweep",
    { every: config.APPLICATION_SWEEP_INTERVAL_MS },
    {
      name: "application.sweep",
      opts: {
        attempts: 4,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: true,
        removeOnFail: 20,
      },
    },
  );
  await queue.upsertJobScheduler(
    "contacts-sweep",
    { every: config.CONTACT_SWEEP_INTERVAL_MS },
    {
      name: "contact.sweep",
      opts: { removeOnComplete: true, removeOnFail: 20 },
    },
  );
  const adminMail = app.get(AdminMailService);
  await queue.upsertJobScheduler(
    "admin-mail-sweep",
    { every: config.CONTACT_SWEEP_INTERVAL_MS },
    {
      name: "admin.mail.sweep",
      opts: { removeOnComplete: true, removeOnFail: 20 },
    },
  );
  await queue.upsertJobScheduler(
    "account-privacy-sweep",
    { every: config.ACCOUNT_PURGE_SWEEP_INTERVAL_MS },
    {
      name: "privacy.sweep",
      opts: {
        attempts: 5,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: true,
        removeOnFail: 20,
      },
    },
  );
  const processJob = async (job: Job, token?: string) => {
    if (job.name === "github.import")
      return app.get(GitHubImportService).run(job as Job<ImportJob>, token);
    if (job.name === "admin.mail.sweep") return adminMail.dispatch(queue);
    if (job.name === "admin.mail" && uuid.test(job.data?.auditId))
      return adminMail.deliver(job.data as AdminMailJob);
    if (job.name === "matching.sweep")
      return matching.sweep((job.data as { version: string }).version);
    if (job.name === "application.sweep") return applications.sweep(queue);
    if (job.name === "application.expire")
      return applications.expire(job.data as { applicationId: string });
    if (job.name === "contact.sweep") return contacts.sweep(queue);
    if (job.name === "privacy.sweep") return privacy.sweep();
    if (job.name === "contact.event") return contacts.consume(job.data, queue);
    if (job.name === "contact.expire" && uuid.test(job.data?.requestId))
      return contacts.expire(job.data.requestId);
    if (
      job.name === "notification.deliver" &&
      uuid.test(job.data?.notificationId)
    )
      return contacts.deliver(job.data.notificationId);
    throw new UnrecoverableError("Unknown job type");
  };
  const worker = new Worker(
    config.SCOUTLY_QUEUE_NAME,
    (job, token) =>
      withRequestId(randomUUID(), async () => {
        try {
          return await processJob(job, token);
        } catch (error) {
          if (!(error instanceof DelayedError))
            telemetry.failure("job_failure", job.name);
          throw publicJobError(error);
        }
      }),
    { connection },
  );

  worker.on("error", () => telemetry.failure("worker_runtime"));
  const shutdown = async () => {
    try {
      await worker.close();
    } finally {
      await queue.close();
      connection.disconnect();
      await app.close();
      await telemetry.flush();
    }
  };
  process.once(
    "SIGINT",
    () => void shutdown().catch(() => startupFailure("worker")),
  );
  process.once(
    "SIGTERM",
    () => void shutdown().catch(() => startupFailure("worker")),
  );

  await worker.waitUntilReady();
  telemetry.ready();
}

void main().catch(() => startupFailure("worker"));
