import { NestFactory } from "@nestjs/core";
import { SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";
import { loadConfig } from "./config";
import { createOpenApiDocument } from "./openapi";

async function main() {
  const config = loadConfig();
  const app = await NestFactory.create(AppModule);
  SwaggerModule.setup("docs", app, () => createOpenApiDocument(app));
  app.enableShutdownHooks();
  await app.listen(config.API_PORT);
}

void main();
