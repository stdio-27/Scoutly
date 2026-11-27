import { AdminMailService, type AdminMailJob } from "@scoutly/api/admin-mail";
import { MatchingService } from "@scoutly/api/matching";
import {
  GitHubImportService,
  type ImportJob,
} from "@scoutly/api/github-import";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "@scoutly/api";
import { loadConfig } from "@scoutly/api/config";
import { type Job, Queue, UnrecoverableError, Worker } from "bullmq";
import Redis from "ioredis";

async function main() {
  const config = loadConfig();
  const app = await NestFactory.createApplicationContext(AppModule);
  const connection = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: null,
  });
  const matching = app.get(MatchingService);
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
  const worker = new Worker<ImportJob | AdminMailJob | { version: string }>(
    config.SCOUTLY_QUEUE_NAME,
    async (job, token) => {
      if (job.name === "github.import")
        return app.get(GitHubImportService).run(job as Job<ImportJob>, token);
      if (job.name === "admin.mail")
        return app.get(AdminMailService).deliver(job.data as AdminMailJob);
      if (job.name === "matching.sweep")
        return matching.sweep((job.data as { version: string }).version);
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
