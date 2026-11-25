import assert from "node:assert/strict";
import { NestFactory } from "@nestjs/core";
import { test } from "vitest";
import { AppModule } from "../dist/app.module.js";
import { createOpenApiDocument } from "../dist/openapi.js";

test("health responds over HTTP and is documented in OpenAPI", async ({
  onTestFinished,
}) => {
  const app = await NestFactory.create(AppModule, { logger: false });
  onTestFinished(() => app.close());
  await app.listen(0, "127.0.0.1");

  const response = await fetch(new URL("/health", await app.getUrl()));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok" });
  assert.ok(createOpenApiDocument(app).paths["/health"].get.responses["200"]);
});
