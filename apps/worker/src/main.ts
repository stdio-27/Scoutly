import { AdminMailService, type AdminMailJob } from "@scoutly/api/admin-mail";
import {
  GitHubImportService,
  type ImportJob,
} from "@scoutly/api/github-import";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "@scoutly/api";
import { loadConfig } from "@scoutly/api/config";
import { type Job, UnrecoverableError, Worker } from "bullmq";
import Redis from "ioredis";

async function main() {
  const config = loadConfig();
  const app = await NestFactory.createApplicationContext(AppModule);
  const connection = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: null,
  });
  const worker = new Worker<ImportJob | AdminMailJob>(
    config.SCOUTLY_QUEUE_NAME,
    async (job, token) => {
      if (job.name === "github.import")
        return app.get(GitHubImportService).run(job as Job<ImportJob>, token);
      if (job.name === "admin.mail")
        return app.get(AdminMailService).deliver(job.data as AdminMailJob);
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
