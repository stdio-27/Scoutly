import { cookies } from "next/headers";
import { apiBase } from "./auth-server";

export async function accountApi<T>(path: string): Promise<T> {
  const response = await fetch(new URL(path, apiBase()), {
    headers: { cookie: (await cookies()).toString() },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Could not load account information.");
  return response.json();
}
