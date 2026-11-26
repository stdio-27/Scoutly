import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { apiBase, requireSession } from "../../../../lib/auth-server";

export async function studentOpeningsResponse(id?: string) {
  if ((await requireSession()).role !== "student") redirect("/account");
  const response = await fetch(
    new URL("/openings" + (id ? "/" + encodeURIComponent(id) : ""), apiBase()),
    {
      headers: { cookie: (await cookies()).toString() },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (response.status === 401) redirect("/renew");
  return response;
}
