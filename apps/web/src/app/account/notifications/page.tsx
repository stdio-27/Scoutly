import { NextPage } from "../../../components/next-page";
import { cursorPath, type CursorParams } from "../../../lib/cursor";
import type {
  NotificationInbox,
  NotificationPreferences,
} from "@scoutly/shared";
import { redirect } from "next/navigation";
import { accountApi, accountPage } from "../../../lib/account-api";
import { requireSession } from "../../../lib/auth-server";
import { NotificationsPanel } from "./notifications-panel";

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: CursorParams;
}) {
  const { role } = await requireSession();
  if (role !== "student" && role !== "recruiter") redirect("/account");
  const cursor = (await searchParams).cursor;
  const [inbox, preferences] = await Promise.all([
    accountPage<NotificationInbox>(cursorPath("/me/notifications", cursor)),
    accountApi<NotificationPreferences>("/me/notifications/preferences"),
  ]);
  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-6 py-10">
      <h1 className="text-3xl font-semibold">Notifications</h1>
      <NotificationsPanel initial={inbox.data} preferences={preferences} />
      <NextPage cursor={inbox.nextCursor} />
    </main>
  );
}
