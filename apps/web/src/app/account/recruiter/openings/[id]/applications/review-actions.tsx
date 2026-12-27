"use client";

import type { OpeningApplications } from "@scoutly/shared";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "../../../../../../components/ui/button";
import { declineReasons } from "../../../../../../lib/applications";
import { inputClass } from "../../../../../../lib/management";
import { browserApi, browserData } from "../../../../../../lib/browser-api";

type Application = OpeningApplications["applications"][number];
type ReviewAction = Application["allowedActions"][number];

export function ReviewActions({ application }: { application: Application }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showDecline, setShowDecline] = useState(false);

  async function review(
    action: ReviewAction,
    fields?: { reason: keyof typeof declineReasons; note: string },
  ) {
    if (action === "decline" && !fields) return;
    setBusy(true);
    setError("");
    try {
      browserData(
        await browserApi("management").POST(
          "/recruiter/openings/{id}/applications/{applicationId}/review",
          {
            params: {
              path: {
                id: application.openingId,
                applicationId: application.id,
              },
            },
            body:
              action === "decline" && fields
                ? { action, ...fields }
                : { action: action === "invite" ? "invite" : "shortlist" },
          },
        ),
      );
      setShowDecline(false);
      router.refresh();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not update the application.",
      );
    } finally {
      setBusy(false);
    }
  }

  function decline(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const reason = String(data.get("reason"));
    if (
      reason !== "skills_gap" &&
      reason !== "role_filled" &&
      reason !== "not_a_fit" &&
      reason !== "other"
    )
      return;
    void review("decline", {
      reason,
      note: String(data.get("note")),
    });
  }

  if (!application.allowedActions.length) return null;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {application.allowedActions.includes("shortlist") && (
          <Button disabled={busy} onClick={() => void review("shortlist")}>
            Shortlist
          </Button>
        )}
        {application.allowedActions.includes("invite") && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void review("invite")}
          >
            Invite to exchange contact details
          </Button>
        )}
        {application.allowedActions.includes("decline") && (
          <Button
            variant="outline"
            disabled={busy}
            aria-expanded={showDecline}
            onClick={() => setShowDecline((visible) => !visible)}
          >
            Decline
          </Button>
        )}
      </div>
      {application.allowedActions.includes("invite") && (
        <p className="text-sm text-slate-300">
          Sending this invitation gives your consent to share your selected
          details if the student accepts and consents. Details already revealed
          cannot be un-seen.
        </p>
      )}
      {showDecline && (
        <form
          onSubmit={decline}
          className="grid gap-3 rounded border border-slate-600 p-3"
        >
          <label>
            Decline reason
            <select
              className={inputClass}
              name="reason"
              required
              defaultValue=""
            >
              <option value="" disabled>
                Select a reason
              </option>
              {Object.entries(declineReasons).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Optional feedback
            <textarea
              name="note"
              maxLength={300}
              rows={3}
              className={inputClass}
            />
          </label>
          <Button className="justify-self-start" type="submit" disabled={busy}>
            Confirm decline
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}
