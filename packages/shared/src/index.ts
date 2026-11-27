import createClient from "openapi-fetch";
import { z } from "zod";
import type { components, paths } from "./generated/api";

export const healthSchema = z.object({ status: z.literal("ok") });
export type Health = z.infer<typeof healthSchema>;
export type SessionDetails = components["schemas"]["SessionDetails"];
export type OpeningBrief =
  paths["/openings/{id}"]["get"]["responses"][200]["content"]["application/json"];
export type StudentMatch =
  paths["/openings/{id}/match"]["get"]["responses"][200]["content"]["application/json"];
export type StudentMatchList =
  paths["/matches/openings"]["get"]["responses"][200]["content"]["application/json"];
export type OpeningRanking =
  paths["/recruiter/openings/{id}/matches"]["get"]["responses"][200]["content"]["application/json"];
export type ApplicationOptions =
  paths["/openings/{id}/application-options"]["get"]["responses"][200]["content"]["application/json"];
export type StudentApplications =
  paths["/me/applications"]["get"]["responses"][200]["content"]["application/json"];
export type OpeningApplications =
  paths["/recruiter/openings/{id}/applications"]["get"]["responses"][200]["content"]["application/json"];

export function createApiClient(baseUrl: string) {
  return createClient<paths>({ baseUrl });
}
