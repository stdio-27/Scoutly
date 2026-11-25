import { NestFactory } from "@nestjs/core";
import { AppModule } from "@scoutly/api";
import { loadConfig } from "@scoutly/api/config";
import { UnrecoverableError, Worker } from "bullmq";
import Redis from "ioredis";

async function main() {
  const config = loadConfig();
  const app = await NestFactory.createApplicationContext(AppModule);
  const connection = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: null,
  });
  const worker = new Worker(
    "scoutly",
    async () => {
      throw new UnrecoverableError("No job handlers are registered");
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
