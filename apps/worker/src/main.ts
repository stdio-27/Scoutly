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
import { type Job, Queue, UnrecoverableError, Worker } from "bullmq";
import Redis from "ioredis";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function main() {
  const config = loadConfig();
  const app = await NestFactory.createApplicationContext(AppModule);
  const connection = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: null,
  });
  const matching = app.get(MatchingService);
  const applications = app.get(ApplicationJobsService);
  const contacts = app.get(ContactJobsService);
  const privacy = app.get(PrivacyJobsService);
  const queue = new Queue(config.SCOUTLY_QUEUE_NAME, { connection });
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
  const worker = new Worker(
    config.SCOUTLY_QUEUE_NAME,
    async (job, token) => {
      if (job.name === "github.import")
        return app.get(GitHubImportService).run(job as Job<ImportJob>, token);
      if (job.name === "admin.mail")
        return app.get(AdminMailService).deliver(job.data as AdminMailJob);
      if (job.name === "matching.sweep")
        return matching.sweep((job.data as { version: string }).version);
      if (job.name === "application.sweep") return applications.sweep(queue);
      if (job.name === "application.expire")
        return applications.expire(job.data as { applicationId: string });
      if (job.name === "contact.sweep") return contacts.sweep(queue);
      if (job.name === "privacy.sweep") return privacy.sweep();
      if (job.name === "contact.event")
        return contacts.consume(job.data, queue);
      if (job.name === "contact.expire" && uuid.test(job.data?.requestId))
        return contacts.expire(job.data.requestId);
      if (
        job.name === "notification.deliver" &&
        uuid.test(job.data?.notificationId)
      )
        return contacts.deliver(job.data.notificationId);
      throw new UnrecoverableError("Unknown job type");
    },
    { connection },
  );

  worker.on("error", (error) =>
    console.error("BullMQ worker error:", error.message),
  );
  const shutdown = async () => {
    try {
      await worker.close();
    } finally {
      await queue.close();
      connection.disconnect();
      await app.close();
    }
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());

  await worker.waitUntilReady();
  console.info("Scoutly worker is ready");
}

void main();
