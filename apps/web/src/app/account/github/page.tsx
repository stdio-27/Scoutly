import { redirect } from "next/navigation";
import { requireSession } from "../../../lib/auth-server";
import { GitHubPanel } from "./github-panel";

export default async function GitHubPage() {
  if ((await requireSession()).role !== "student") redirect("/account");
  return <GitHubPanel />;
}
