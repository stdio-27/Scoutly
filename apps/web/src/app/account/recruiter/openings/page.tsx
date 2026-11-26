import { redirect } from "next/navigation";
import { requireSession } from "../../../../lib/auth-server";
import { OpeningsDashboard } from "./openings-dashboard";

export default async function RecruiterOpeningsPage() {
  if ((await requireSession()).role !== "recruiter") redirect("/account");
  return <OpeningsDashboard />;
}
