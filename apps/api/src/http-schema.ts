import { BadRequestException } from "@nestjs/common";
import type { ApiResponseSchemaHost } from "@nestjs/swagger";
import { z } from "zod";

export function httpSchema(
  value: z.ZodType,
  io: "input" | "output" = "output",
) {
  return z.toJSONSchema(value, {
    io,
    target: "openapi-3.0",
  }) as ApiResponseSchemaHost["schema"];
}

export function parseHttp<T>(validator: z.ZodType<T>, value: unknown) {
  const result = validator.safeParse(value);
  if (!result.success)
    throw new BadRequestException(result.error.issues[0].message);
  return result.data;
}
