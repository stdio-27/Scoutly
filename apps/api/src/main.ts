import { NestFactory } from "@nestjs/core";
import { SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";
import { loadConfig } from "./config";
import { createOpenApiDocument } from "./openapi";
import { startTelemetry, startupFailure } from "./security/telemetry";

async function main() {
  const config = loadConfig();
  const logger = startTelemetry("api", config.SENTRY_DSN);
  const app = await NestFactory.create(AppModule, {
    logger,
    abortOnError: false,
  });
  SwaggerModule.setup("docs", app, () => createOpenApiDocument(app));
  app.enableShutdownHooks();
  await app.listen(config.API_PORT);
}

void main().catch(() => startupFailure("api"));
