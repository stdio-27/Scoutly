"use client";

import { useState, type FormEvent } from "react";
import type {
  ContactPreferences,
  ContactRequests,
  RevealedContact,
} from "@scoutly/shared";
import { Button } from "../../../components/ui/button";
import { ReportAction } from "../../../components/report-action";
import { blockClass, inputClass } from "../../../lib/management";
import { browserApi, browserData } from "../../../lib/browser-api";

type Request = ContactRequests[number];
type Role = "student" | "recruiter";
const disclosure =
  "Shared details can be revoked. Details already revealed cannot be un-seen.";

function RequestCard({ initial, role }: { initial: Request; role: Role }) {
  const [request, setRequest] = useState(initial);
  const [confirmed, setConfirmed] = useState(false);
  const [details, setDetails] = useState<RevealedContact | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(initial.blocked ?? false);
  const mine = request.initiatedBy === role;
  const params = { path: { id: request.id } };

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setDetails(null);
    try {
      await task();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not update the request.",
      );
    } finally {
      setBusy(false);
    }
  }

  function decide(action: "accept" | "decline" | "withdraw") {
    void run(async () => {
      setRequest(
        browserData(
          await browserApi("management").POST("/me/contacts/{id}/decision", {
            params,
            body:
              action === "accept" && confirmed
                ? { action, consent: true }
                : { action },
          }),
        ),
      );
    });
  }

  return (
    <article className={blockClass}>
      <h3 className="font-semibold">
        {request.applicationId
          ? "Application invitation"
          : mine
            ? "Sent request"
            : "Received request"}{" "}
        · {request.state}
      </h3>
      {initial.counterpartyLabel && (
        <p className="break-words">
          {role === "recruiter" ? "@" : ""}
          {initial.counterpartyLabel}
        </p>
      )}
      {request.message && (
        <p className="whitespace-pre-wrap break-words">{request.message}</p>
      )}
      {!blocked && request.state === "pending" && (
        <>
          <p>
            Expires{" "}
            <time dateTime={request.expiresAt}>
              {request.expiresAt.slice(0, 10)} UTC
            </time>
          </p>
          {!request.myConsent && (
            <label className="flex gap-2">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              I agree to exchange the contact details we each choose to share.{" "}
              {disclosure}
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {mine ? (
              !request.applicationId && (
                <Button disabled={busy} onClick={() => decide("withdraw")}>
                  Withdraw request
                </Button>
              )
            ) : (
              <>
                <Button
                  disabled={busy || (!confirmed && !request.myConsent)}
                  onClick={() => decide("accept")}
                >
                  Accept request
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => decide("decline")}
                >
                  Decline request
                </Button>
              </>
            )}
            {request.myConsent && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    setConfirmed(false);
                    setRequest(
                      browserData(
                        await browserApi("management").PUT(
                          "/me/contacts/{id}/consent",
                          { params, body: { consent: false } },
                        ),
                      ),
                    );
                  })
                }
              >
                Revoke contact consent
              </Button>
            )}
            {mine && !request.myConsent && (
              <Button
                disabled={busy || !confirmed}
                onClick={() =>
                  void run(async () => {
                    setRequest(
                      browserData(
                        await browserApi("management").PUT(
                          "/me/contacts/{id}/consent",
                          { params, body: { consent: true } },
                        ),
                      ),
                    );
                  })
                }
              >
                Grant contact consent
              </Button>
            )}
          </div>
        </>
      )}
      {!blocked && request.state === "accepted" && (
        <>
          <p>{disclosure}</p>
          <div className="flex flex-wrap gap-2">
            {request.canReveal &&
              (details ? (
                <Button variant="outline" onClick={() => setDetails(null)}>
                  Hide contact details
                </Button>
              ) : (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(async () =>
                      setDetails(
                        browserData(
                          await browserApi("management").POST(
                            "/me/contacts/{id}/reveal",
                            { params },
                          ),
                        ),
                      ),
                    )
                  }
                >
                  Reveal contact details
                </Button>
              ))}
            {request.myConsent ? (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    setConfirmed(false);
                    setRequest(
                      browserData(
                        await browserApi("management").PUT(
                          "/me/contacts/{id}/consent",
                          { params, body: { consent: false } },
                        ),
                      ),
                    );
                  })
                }
              >
                Revoke contact consent
              </Button>
            ) : (
              <div className="grid gap-2">
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(event) => setConfirmed(event.target.checked)}
                  />
                  I agree to exchange the contact details we each choose to
                  share.
                </label>
                <Button
                  disabled={busy || !confirmed}
                  onClick={() =>
                    void run(async () =>
                      setRequest(
                        browserData(
                          await browserApi("management").PUT(
                            "/me/contacts/{id}/consent",
                            { params, body: { consent: true } },
                          ),
                        ),
                      ),
                    )
                  }
                >
                  Grant contact consent
                </Button>
              </div>
            )}
          </div>
          {details && (
            <dl className="grid gap-2 break-words">
              {details.email && (
                <div>
                  <dt className="font-semibold">Email</dt>
                  <dd>{details.email}</dd>
                </div>
              )}
              {details.phone && (
                <div>
                  <dt className="font-semibold">Phone</dt>
                  <dd>{details.phone}</dd>
                </div>
              )}
              {details.linkedin && (
                <div>
                  <dt className="font-semibold">LinkedIn</dt>
                  <dd>
                    <a
                      className="text-sky-300 underline"
                      href={details.linkedin}
                      rel="noreferrer"
                      target="_blank"
                    >
                      {details.linkedin}
                    </a>
                  </dd>
                </div>
              )}
              {!details.email && !details.phone && !details.linkedin && (
                <div>
                  <dt>Shared details</dt>
                  <dd>No fields are currently shared.</dd>
                </div>
              )}
            </dl>
          )}
        </>
      )}
      {busy && <p role="status">Updating request…</p>}
      {role === "student" && (
        <div className="grid gap-2">
          <ReportAction targetType="recruiter" reference={request.id} />
          {blocked ? (
            <p role="status">Recruiter blocked.</p>
          ) : (
            <button
              type="button"
              disabled={busy}
              className="justify-self-start text-rose-200 underline"
              onClick={() =>
                void run(async () => {
                  browserData(
                    await browserApi("management").POST(
                      "/me/safety/blocks/{contactId}",
                      { params: { path: { contactId: request.id } } },
                    ),
                  );
                  setBlocked(true);
                })
              }
            >
              Block recruiter
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
    </article>
  );
}

export function ContactsPanel({
  requests,
  preferences,
  role,
}: {
  requests: ContactRequests;
  preferences: ContactPreferences;
  role: Role;
}) {
  const [fields, setFields] = useState(preferences);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setStatus("");
    try {
      setFields(
        browserData(
          await browserApi("management").PUT("/me/contacts/preferences", {
            body: {
              ...fields,
              phone: fields.phone?.trim() || null,
              linkedin: fields.linkedin?.trim() || null,
            },
          }),
        ),
      );
      setStatus("Contact preferences saved.");
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not save contact preferences.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <form onSubmit={save} className={blockClass}>
        <h2 className="text-xl font-semibold">Shared contact details</h2>
        <p>
          These details are visible only after mutual consent. Clear a field to
          revoke it. {disclosure}
        </p>
        <label className="flex gap-2">
          <input
            type="checkbox"
            checked={fields.shareEmail}
            onChange={(event) =>
              setFields({ ...fields, shareEmail: event.target.checked })
            }
          />{" "}
          Share my verified email address
        </label>
        <label>
          Phone
          <input
            className={inputClass}
            type="tel"
            maxLength={24}
            value={fields.phone ?? ""}
            onChange={(event) =>
              setFields({ ...fields, phone: event.target.value })
            }
          />
        </label>
        <label>
          LinkedIn profile URL
          <input
            className={inputClass}
            type="url"
            value={fields.linkedin ?? ""}
            onChange={(event) =>
              setFields({ ...fields, linkedin: event.target.value })
            }
          />
        </label>
        <Button type="submit" className="justify-self-start" disabled={busy}>
          {busy ? "Saving…" : "Save preferences"}
        </Button>
        {status && <p role="status">{status}</p>}
        {error && (
          <p role="alert" className="text-rose-300">
            {error}
          </p>
        )}
      </form>
      <section className="grid gap-3">
        <h2 className="text-xl font-semibold">Contact requests</h2>
        {!requests.length && <p>You have no contact requests.</p>}
        {requests.map((request) => (
          <RequestCard key={request.id} initial={request} role={role} />
        ))}
      </section>
    </>
  );
}
