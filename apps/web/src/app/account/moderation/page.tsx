import { NextPage } from "../../../components/next-page";
import { cursorPath, type CursorParams } from "../../../lib/cursor";
import { redirect } from "next/navigation";
import { accountPage } from "../../../lib/account-api";
import { requireSession } from "../../../lib/auth-server";
import { ModerationQueue, type QueueEntry } from "./queue";

export default async function Moderation({
  searchParams,
}: {
  searchParams: CursorParams;
}) {
  if ((await requireSession()).role !== "platform_admin") redirect("/account");
  const reports = await accountPage<QueueEntry[]>(
    cursorPath("/admin/moderation", (await searchParams).cursor),
  );
  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-6 py-12">
      <h1 className="text-3xl font-semibold">Moderation queue</h1>
      <ModerationQueue reports={reports.data} />
      <NextPage cursor={reports.nextCursor} />
    </main>
  );
}
