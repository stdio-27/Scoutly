import { createApiClient, type SessionDetails } from "@scoutly/shared";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

export const apiBase = () =>
  process.env.API_BASE_URL ?? "http://127.0.0.1:3001";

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
  if (session) return session;
  if ((await cookies()).has("__Host-scoutly-refresh")) redirect("/renew");
  redirect("/login");
}
