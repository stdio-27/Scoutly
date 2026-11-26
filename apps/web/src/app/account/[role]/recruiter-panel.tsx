"use client";
import Link from "next/link";

import { type FormEvent, useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";
import { blockClass, inputClass, management } from "../../../lib/management";

type Onboarding = {
  approvalStatus: "pending" | "approved" | "rejected";
  submitted: boolean;
  editable: boolean;
  canEditCompany: boolean;
  reviewReason: string | null;
  organization: {
    id: string;
    name: string;
    website: string | null;
    hiringFor: string | null;
  };
  joinableOrganization: { id: string; name: string } | null;
};

export function RecruiterPanel() {
  const [data, setData] = useState<Onboarding | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void management<Onboarding>("recruiter/onboarding")
      .then(setData)
      .catch((failure) => setError(failure.message));
  }, []);

  async function submit(company: object) {
    setBusy(true);
    setError("");
    try {
      setData(
        await management<Onboarding>("recruiter/onboarding", "PUT", company),
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not submit the application.",
      );
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(Object.fromEntries(new FormData(event.currentTarget)));
  }

  return (
    <div className="mt-6 grid gap-4">
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
      {!data && !error && <p role="status">Loading recruiter status…</p>}
      {data && (
        <>
          <section aria-label="Recruiter status" className={blockClass}>
            <h2 className="text-lg font-semibold">Recruiter status</h2>
            <p className="font-medium capitalize">{data.approvalStatus}</p>
            {data.approvalStatus === "pending" && (
              <p>
                {data.submitted
                  ? "Your company profile is awaiting review."
                  : "Complete a company profile or join your organization to submit it for review."}
              </p>
            )}
            {data.approvalStatus === "approved" && (
              <div className="flex flex-wrap gap-4">
                <Link
                  href="/account/recruiter/discovery"
                  className="text-sky-300 underline"
                >
                  Discover students
                </Link>
                <Link
                  href="/account/recruiter/openings"
                  className="text-sky-300 underline"
                >
                  Your openings
                </Link>
              </div>
            )}
            {data.reviewReason && (
              <p className="whitespace-pre-wrap break-words text-slate-200">
                {data.reviewReason}
              </p>
            )}
          </section>
          {data.joinableOrganization && (
            <section className={blockClass}>
              <h2 className="text-lg font-semibold">Join your organization</h2>
              <p>
                {data.joinableOrganization.name} uses your verified company
                email domain.
              </p>
              <div>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void submit({
                      joinOrganizationId: data.joinableOrganization!.id,
                    })
                  }
                >
                  Join and submit for review
                </Button>
              </div>
            </section>
          )}
          {data.canEditCompany ? (
            <form
              key={data.organization.id + String(data.submitted)}
              className={blockClass}
              onSubmit={save}
            >
              <h2 className="text-lg font-semibold">Company profile</h2>
              <label>
                Company name
                <input
                  className={inputClass}
                  name="name"
                  required
                  maxLength={120}
                  defaultValue={
                    data.organization.website ? data.organization.name : ""
                  }
                />
              </label>
              <label>
                Website
                <input
                  className={inputClass}
                  name="website"
                  type="url"
                  required
                  maxLength={2048}
                  defaultValue={data.organization.website ?? ""}
                />
              </label>
              <label>
                What you hire for
                <textarea
                  className={inputClass}
                  name="hiringFor"
                  required
                  maxLength={1000}
                  defaultValue={data.organization.hiringFor ?? ""}
                />
              </label>
              <div>
                <Button type="submit" disabled={busy}>
                  {busy ? "Submitting…" : "Submit company profile"}
                </Button>
              </div>
            </form>
          ) : (
            <section className={blockClass}>
              <h2 className="text-lg font-semibold">Company profile</h2>
              <p>{data.organization.name}</p>
              {data.organization.website && (
                <p className="break-all">{data.organization.website}</p>
              )}
              {data.organization.hiringFor && (
                <p className="whitespace-pre-wrap break-words">
                  {data.organization.hiringFor}
                </p>
              )}
              {data.approvalStatus === "rejected" && data.editable && (
                <div>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void submit({ joinOrganizationId: data.organization.id })
                    }
                  >
                    Resubmit for review
                  </Button>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
