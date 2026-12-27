import createClient from "openapi-fetch";
import type { Client, ClientOptions } from "openapi-fetch" with {
  "resolution-mode": "require",
};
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
export type ContactRequests =
  paths["/me/contacts"]["get"]["responses"][200]["content"]["application/json"];
export type ContactPreferences =
  paths["/me/contacts/preferences"]["get"]["responses"][200]["content"]["application/json"];
export type RevealedContact =
  paths["/me/contacts/{id}/reveal"]["post"]["responses"][200]["content"]["application/json"];
export type ContactActivity =
  paths["/me/contacts/activity"]["get"]["responses"][200]["content"]["application/json"];
export type SavedStudents =
  paths["/me/contacts/saved-students"]["get"]["responses"][200]["content"]["application/json"];
export type NotificationInbox =
  paths["/me/notifications"]["get"]["responses"][200]["content"]["application/json"];
export type NotificationPreferences =
  paths["/me/notifications/preferences"]["get"]["responses"][200]["content"]["application/json"];

export function createApiClient(
  baseUrl: string,
  options?: ClientOptions,
): Client<paths> {
  return createClient<paths>({ ...options, baseUrl });
}
