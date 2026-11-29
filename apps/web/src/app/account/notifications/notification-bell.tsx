import Link from "next/link";
import type { NotificationInbox } from "@scoutly/shared";
import { accountApi } from "../../../lib/account-api";

export async function NotificationBell() {
  const inbox = await accountApi<NotificationInbox>("/me/notifications").catch(
    () => null,
  );
  const unread = inbox?.unread ?? 0;
  return (
    <Link
      className="inline-flex items-center gap-1 rounded p-2 text-sky-300"
      href="/account/notifications"
      aria-label={
        unread ? "Notifications, " + unread + " unread" : "Notifications"
      }
    >
      <svg
        viewBox="0 0 24 24"
        width="22"
        height="22"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        aria-hidden="true"
      >
        <path d="M18 8a6 6 0 0 0-12 0c0 5-2 7-3 8h18c-1-1-3-3-3-8M10 20a2 2 0 0 0 4 0" />
      </svg>
      {unread > 0 && (
        <span aria-hidden="true" className="text-sm">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}
