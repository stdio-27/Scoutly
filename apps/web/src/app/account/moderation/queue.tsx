"use client";

import { useState } from "react";
import { blockClass, management } from "../../../lib/management";

export type QueueEntry = {
  id: string;
  targetType: string;
  target: string;
  reason: string;
  notes: string;
};
export function ModerationQueue({ reports }: { reports: QueueEntry[] }) {
  const [queue, setQueue] = useState(reports);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  async function resolve(id: string, status: "reviewed" | "dismissed") {
    setBusy(id);
    setError("");
    try {
      await management("admin/moderation/" + id, "PATCH", { status });
      setQueue((rows) => rows.filter((row) => row.id !== id));
    } catch {
      setError("Could not update the report. Reload the queue and try again.");
    }
    setBusy(null);
  }
  return (
    <section className="grid gap-3">
      {error && <p role="alert">{error}</p>}
      {!queue.length && <p role="status">No open reports.</p>}
      {queue.map(({ id, targetType, target, reason, notes }) => (
        <article key={id} className={blockClass}>
          <h2 className="font-semibold">
            {targetType} · {reason}
          </h2>
          <p className="break-words">Target {target}</p>
          {notes && <p className="whitespace-pre-wrap break-words">{notes}</p>}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={busy !== null}
              className="rounded border px-3 py-2"
              onClick={() => void resolve(id, "reviewed")}
            >
              Mark reviewed
            </button>
            <button
              type="button"
              disabled={busy !== null}
              className="rounded border px-3 py-2"
              onClick={() => void resolve(id, "dismissed")}
            >
              Dismiss
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}
