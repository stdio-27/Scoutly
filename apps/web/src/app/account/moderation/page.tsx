import { redirect } from "next/navigation";
import { accountApi } from "../../../lib/account-api";
import { requireSession } from "../../../lib/auth-server";
import { ModerationQueue, type QueueEntry } from "./queue";

export default async function Moderation() {
  if ((await requireSession()).role !== "platform_admin") redirect("/account");
  const reports = await accountApi<QueueEntry[]>("/admin/moderation");
  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-6 py-12">
      <h1 className="text-3xl font-semibold">Moderation queue</h1>
      <ModerationQueue reports={reports} />
    </main>
  );
}
