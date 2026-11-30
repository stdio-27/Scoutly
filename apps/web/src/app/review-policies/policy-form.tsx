"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import type { PolicyVersions } from "../../lib/auth-server";

export function PolicyForm({ versions }: { versions: PolicyVersions }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/auth/consent", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          acceptPolicies: true,
          policyVersions: versions,
        }),
      });
      if (response.ok) {
        window.location.assign("/account");
        return;
      }
      setError(
        response.status === 409
          ? "The policies changed. Reload to review the current versions."
          : "Could not record your acceptance. Try again.",
      );
    } catch {
      setError("Could not record your acceptance. Try again.");
    }
    setBusy(false);
  }

  return (
    <form onSubmit={accept} className="grid gap-4">
      <label className="flex items-start gap-3">
        <input className="mt-1" type="checkbox" required />
        <span>
          I accept the{" "}
          <Link href="/policies" target="_blank" className="underline">
            terms ({versions.terms}) and privacy notice ({versions.privacy})
          </Link>
          .
        </span>
      </label>
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="rounded bg-sky-300 p-3 font-medium text-slate-950 disabled:opacity-60"
      >
        {busy ? "Saving…" : "Accept and continue"}
      </button>
    </form>
  );
}
