import createClient from "openapi-fetch";
import { z } from "zod";
import type { paths } from "./generated/api";

export const healthSchema = z.object({ status: z.literal("ok") });
export type Health = z.infer<typeof healthSchema>;

export function createApiClient(baseUrl: string) {
  return createClient<paths>({ baseUrl });
}
