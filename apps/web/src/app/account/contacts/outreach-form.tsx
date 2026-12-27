"use client";

import { useState, type FormEvent } from "react";
import { Button } from "../../../components/ui/button";
import { blockClass, inputClass } from "../../../lib/management";
import { browserApi, browserData } from "../../../lib/browser-api";

export function OutreachForm({
  target,
}: {
  target: { openingId: string } | { handle: string };
}) {
  const [message, setMessage] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!confirmed) return;
    setBusy(true);
    setError("");
    try {
      const api = browserApi("management");
      browserData(
        "openingId" in target
          ? await api.POST("/me/contacts/student-outreach", {
              body: { ...target, message, consent: true },
            })
          : await api.POST("/me/contacts/recruiter-outreach", {
              body: { ...target, message, consent: true },
            }),
      );
      setSent(true);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not send a contact request.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (sent) return <p role="status">Contact request sent.</p>;
  return (
    <details className={blockClass}>
      <summary className="cursor-pointer font-semibold">
        Request contact
      </summary>
      <form className="mt-4 grid gap-3" onSubmit={submit}>
        <label>
          Optional message. Leave out contact details.
          <textarea
            className={inputClass}
            rows={3}
            maxLength={500}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
        </label>
        <label className="flex gap-2">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
            required
          />
          I agree to exchange the contact details we each choose to share if the
          recipient accepts. Details already revealed cannot be un-seen.
        </label>
        <Button
          type="submit"
          disabled={busy || !confirmed}
          className="justify-self-start"
        >
          {busy ? "Sending…" : "Send contact request"}
        </Button>
        {error && (
          <p role="alert" className="text-rose-300">
            {error}
          </p>
        )}
      </form>
    </details>
  );
}
