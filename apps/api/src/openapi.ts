import type { INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";

export function createOpenApiDocument(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle("Scoutly API")
    .setVersion("0.0.0")
    .build();
  return SwaggerModule.createDocument(app, config);
}
