import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { apiBase, requireSession } from "../../../../lib/auth-server";
import { DiscoveryPanel } from "./discovery-panel";

export default async function DiscoveryPage() {
  if ((await requireSession()).role !== "recruiter") redirect("/account");
  const response = await fetch(new URL("/discovery/colleges", apiBase()), {
    headers: { cookie: (await cookies()).toString() },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (response.status === 403) redirect("/account/recruiter");
  if (!response.ok) throw new Error("Could not load discovery");
  return <DiscoveryPanel colleges={await response.json()} />;
}
