"use client";

import type { ApplicationOptions } from "@scoutly/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "../../../../../../components/ui/button";
import { blockClass, inputClass } from "../../../../../../lib/management";

import { browserApi, browserData } from "../../../../../../lib/browser-api";

type Mapping = { projectId: string; requirementId: string };
export function ApplyForm({ options }: { options: ApplicationOptions }) {
  const router = useRouter();
  const [proofs, setProofs] = useState<Mapping[]>([]);
  const [checked, setChecked] = useState(false);
  const [contactConsent, setContactConsent] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chosenProjects = new Set(proofs.map(({ projectId }) => projectId));
  const must = options.requirements.filter(({ kind }) => kind === "must");
  const covered = must.filter(({ requirementId }) =>
    proofs.some((proof) => proof.requirementId === requirementId),
  ).length;
  const coverage = must.length ? (covered * 100) / must.length : 0;

  function toggle(requirementId: string, projectId: string, active: boolean) {
    setProofs((current) =>
      active
        ? [...current, { requirementId, projectId }]
        : current.filter(
            (item) =>
              item.requirementId !== requirementId ||
              item.projectId !== projectId,
          ),
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (
      !checked ||
      !proofs.length ||
      coverage < options.minimumCoverage ||
      busy
    )
      return;
    setBusy(true);
    setError("");
    try {
      if (options.consent.version !== "opening-proof-sharing-v1")
        throw new Error("Reload to review the current proof-sharing consent.");
      browserData(
        await browserApi("management").POST("/openings/{id}/applications", {
          params: { path: { id: options.openingId } },
          body: {
            note,
            proofs,
            consent: true,
            consentVersion: options.consent.version,
            contactConsent,
          },
        }),
      );
      router.push("/account/student/applications");
      router.refresh();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not submit your application.",
      );
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className={blockClass}>
      <p>
        Attach one to three published projects and cover at least{" "}
        {options.minimumCoverage}% of the must-have requirements.
      </p>
      <p role="status" className="text-sm text-slate-300">
        {chosenProjects.size} of 3 projects selected · {covered} of{" "}
        {must.length} must-haves covered
      </p>
      {options.requirements.map(
        ({ requirementId, skill, kind, proofExpected, evidence }) => (
          <fieldset
            key={requirementId}
            className="grid gap-2 rounded border border-slate-700 p-3"
            disabled={busy}
          >
            <legend className="px-1 font-medium">
              {skill} · {kind === "must" ? "Must have" : "Nice to have"}
            </legend>
            {proofExpected && (
              <p className="whitespace-pre-wrap break-words text-slate-300">
                {proofExpected}
              </p>
            )}
            {evidence.length === 0 && (
              <p className="text-sm text-slate-300">
                You have no published proof for this skill.{" "}
                <Link
                  href="/account/profile"
                  className="text-sky-300 underline"
                >
                  Edit your projects
                </Link>
              </p>
            )}
            {evidence.map(({ projectId, title }) => (
              <label
                key={projectId}
                className="flex items-start gap-2 break-words"
              >
                <input
                  className="mt-1"
                  type="checkbox"
                  checked={proofs.some(
                    (proof) =>
                      proof.requirementId === requirementId &&
                      proof.projectId === projectId,
                  )}
                  disabled={
                    chosenProjects.size >= 3 && !chosenProjects.has(projectId)
                  }
                  onChange={(event) =>
                    toggle(requirementId, projectId, event.target.checked)
                  }
                />
                {title}
              </label>
            ))}
          </fieldset>
        ),
      )}
      <label>
        Optional note
        <textarea
          className={inputClass}
          rows={3}
          maxLength={300}
          value={note}
          aria-describedby={
            options.blindFirst ? "blind-note-warning" : undefined
          }
          disabled={busy}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      {options.blindFirst && (
        <p className="text-amber-200" id="blind-note-warning">
          Avoid names, contact details, and other identifying information in
          your note. The recruiter can read it only after shortlisting you.
        </p>
      )}
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          required
          checked={checked}
          disabled={busy}
          onChange={(event) => setChecked(event.target.checked)}
          className="mt-1"
        />
        {options.consent.text}
      </label>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={contactConsent}
          disabled={busy}
          onChange={(event) => setContactConsent(event.target.checked)}
          className="mt-1"
        />
        <span>
          {options.contactConsentText}{" "}
          <span className="text-slate-300">Optional</span>
        </span>
      </label>
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
      <Button
        className="justify-self-start"
        type="submit"
        disabled={
          busy ||
          !checked ||
          !proofs.length ||
          coverage < options.minimumCoverage
        }
      >
        {busy ? "Submitting…" : "Submit application"}
      </Button>
    </form>
  );
}
