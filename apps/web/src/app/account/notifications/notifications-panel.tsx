"use client";

import type {
  NotificationInbox,
  NotificationPreferences,
} from "@scoutly/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "../../../components/ui/button";
import { blockClass, management } from "../../../lib/management";

export function NotificationsPanel({
  initial,
  preferences,
}: {
  initial: NotificationInbox;
  preferences: NotificationPreferences;
}) {
  const router = useRouter();
  const [read, setRead] = useState<string[]>([]);
  const [enabled, setEnabled] = useState(preferences.emailEnabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await task();
      router.refresh();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not update notifications.",
      );
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await management("me/notifications/preferences", "PUT", {
        emailEnabled: enabled,
      });
      setStatus(
        enabled
          ? "Optional email notifications are on."
          : "You unsubscribed from optional email notifications.",
      );
    });
  }

  return (
    <>
      {!initial.items.length && <p>You have no notifications.</p>}
      <ul className="grid gap-3">
        {initial.items.map((item) => (
          <li className={blockClass} key={item.id}>
            <Link href={item.href} className="text-sky-300 underline">
              {item.message}
            </Link>
            <time className="text-sm text-slate-300" dateTime={item.createdAt}>
              {item.createdAt.slice(0, 10)}
            </time>
            {!item.readAt && !read.includes(item.id) && (
              <Button
                variant="outline"
                className="justify-self-start"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await management(
                      "me/notifications/" + item.id + "/read",
                      "POST",
                    );
                    setRead((ids) => [...ids, item.id]);
                  })
                }
              >
                Mark as read
              </Button>
            )}
          </li>
        ))}
      </ul>
      <form className={blockClass} id="preferences" onSubmit={save}>
        <h2 className="text-xl font-semibold">Email preferences</h2>
        <label className="flex gap-2">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />{" "}
          Send optional notification emails
        </label>
        <p>Consent and security notices are always enabled.</p>
        <Button type="submit" className="justify-self-start" disabled={busy}>
          {busy ? "Updating…" : "Save email preferences"}
        </Button>
      </form>
      {status && <p role="status">{status}</p>}
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
    </>
  );
}
