import { createApiClient, type SessionDetails } from "@scoutly/shared";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

export const apiBase = () =>
  process.env.API_BASE_URL ?? "http://127.0.0.1:3001";

export type PolicyVersions = { terms: string; privacy: string };

export const findPolicyStatus = cache(
  async (): Promise<{ versions: PolicyVersions; required: boolean }> => {
    const response = await fetch(new URL("/auth/consent", apiBase()), {
      headers: { cookie: (await cookies()).toString() },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 401) redirect("/renew");
    if (!response.ok) throw new Error("Could not check policy acceptance");
    return response.json();
  },
);

export const findSession = cache(async (): Promise<SessionDetails | null> => {
  const cookie = (await cookies()).toString();
  if (!cookie) return null;

  const { data, response } = await createApiClient(apiBase()).GET("/auth/me", {
    headers: { cookie },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (response.status === 401) return null;
  if (!data) throw new Error("Could not load the session");
  return data;
});

export async function requireSession() {
  const session = await findSession();
  if (session) {
    if ((await findPolicyStatus()).required) redirect("/review-policies");
    return session;
  }
  if ((await cookies()).has("__Host-scoutly-refresh")) redirect("/renew");
  redirect("/login");
}
