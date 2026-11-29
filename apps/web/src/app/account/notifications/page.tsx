import type {
  NotificationInbox,
  NotificationPreferences,
} from "@scoutly/shared";
import { redirect } from "next/navigation";
import { accountApi } from "../../../lib/account-api";
import { requireSession } from "../../../lib/auth-server";
import { NotificationsPanel } from "./notifications-panel";

export default async function NotificationsPage() {
  const { role } = await requireSession();
  if (role !== "student" && role !== "recruiter") redirect("/account");
  const [inbox, preferences] = await Promise.all([
    accountApi<NotificationInbox>("/me/notifications"),
    accountApi<NotificationPreferences>("/me/notifications/preferences"),
  ]);
  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-6 py-10">
      <h1 className="text-3xl font-semibold">Notifications</h1>
      <NotificationsPanel initial={inbox} preferences={preferences} />
    </main>
  );
}
