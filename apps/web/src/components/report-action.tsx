"use client";

import { useState, type FormEvent } from "react";
import { inputClass, management } from "../lib/management";

export function ReportAction({
  targetType,
  reference,
}: {
  targetType: "profile" | "opening" | "recruiter";
  reference: string;
}) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">(
    "idle",
  );
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === "sending") return;
    const data = new FormData(event.currentTarget);
    setState("sending");
    try {
      await management("me/safety/reports", "POST", {
        targetType,
        reference,
        reason: data.get("reason"),
        notes: data.get("notes"),
      });
      setState("sent");
    } catch {
      setState("error");
    }
  }
  return (
    <details className="rounded border border-slate-700 p-3">
      <summary className="cursor-pointer text-sky-300">
        Report {targetType}
      </summary>
      {state === "sent" ? (
        <p role="status" className="mt-3">
          Report sent for moderation.
        </p>
      ) : (
        <form onSubmit={send} className="mt-3 grid gap-3">
          <label>
            Reason
            <select
              name="reason"
              className={inputClass}
              required
              defaultValue=""
            >
              <option value="" disabled>
                Select a reason
              </option>
              <option value="harassment">Harassment</option>
              <option value="spam">Spam</option>
              <option value="impersonation">Impersonation</option>
              <option value="inappropriate">Inappropriate content</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label>
            Optional details
            <textarea
              name="notes"
              className={inputClass}
              maxLength={600}
              rows={3}
            />
          </label>
          {state === "error" && (
            <p role="alert">
              Could not send your report. Check that you are signed in and try
              again.
            </p>
          )}
          <button
            type="submit"
            className="justify-self-start rounded border border-slate-600 px-3 py-2"
            disabled={state === "sending"}
          >
            {state === "sending" ? "Sending…" : "Send report"}
          </button>
        </form>
      )}
    </details>
  );
}
