"use client";
import { browserApi } from "../../lib/browser-api";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import type { PolicyVersions } from "../../lib/auth-server";

export default function VerifyPage() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [versions, setVersions] = useState<PolicyVersions | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void browserApi("auth")
      .GET("/auth/policies", {
        cache: "no-store",
        signal: controller.signal,
      })
      .then(({ response, data }) => {
        if (!response.ok || !data) throw new Error();
        setVersions({ terms: data.terms, privacy: data.privacy });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            "Could not load the terms and privacy notice. Reload to try again.",
          );
      });
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const dataRights =
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
      "privacy";
    const data = new FormData(event.currentTarget);
    if (!dataRights && (!versions || !data.has("acceptPolicies"))) {
      setError("Accept the current policies to continue to Scoutly.");
      return;
    }
    const email =
      String(data.get("email")).trim() ||
      sessionStorage.getItem("scoutly-sign-in-email") ||
      "";
    setError("");
    setPending(true);
    try {
      const api = browserApi("auth");
      const code = String(data.get("code"));
      const { response } = dataRights
        ? await api.POST("/auth/verify-for-data-rights", {
            body: { email, code },
          })
        : await api.POST("/auth/verify", {
            body: {
              email,
              code,
              acceptPolicies: true,
              policyVersions: versions ?? undefined,
            },
          });
      if (!response.ok) {
        setError(
          response.status === 401
            ? "The code is invalid or expired."
            : response.status === 409
              ? "The policies changed. Reload this page and review the current versions."
              : "Could not verify the code. Try again.",
        );
        setPending(false);
        return;
      }
      sessionStorage.removeItem("scoutly-sign-in-email");
      window.location.assign(dataRights ? "/privacy-settings" : "/account");
    } catch {
      setError("Could not verify the code. Try again.");
      setPending(false);
    }
  }

  return (
    <main className="mx-auto max-w-md px-6 py-16">
      <h1 className="text-3xl font-semibold">Enter your sign-in code</h1>
      <p className="mt-3 text-slate-300">
        If your email is eligible, check your inbox for a six-digit code.
      </p>
      <form onSubmit={submit} className="mt-8 grid gap-5">
        <label className="grid gap-2">
          Email
          <input
            name="email"
            type="email"
            autoComplete="email"
            placeholder="Use the email from the previous step"
            maxLength={254}
            className="rounded border border-slate-600 bg-slate-900 p-3"
          />
        </label>
        <label className="grid gap-2">
          Six-digit code
          <input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            required
            maxLength={6}
            className="rounded border border-slate-600 bg-slate-900 p-3"
          />
        </label>
        <label className="flex items-start gap-3">
          <input className="mt-1" type="checkbox" name="acceptPolicies" />
          <span>
            I accept the{" "}
            <Link className="underline" href="/policies" target="_blank">
              Scoutly terms and privacy notice
            </Link>
            {versions
              ? " (terms " +
                versions.terms +
                ", privacy " +
                versions.privacy +
                ")."
              : "."}
          </span>
        </label>
        {error && (
          <p role="alert" className="text-rose-300">
            {error}
          </p>
        )}
        <button
          disabled={pending || !versions}
          className="rounded bg-sky-300 p-3 font-medium text-slate-950 disabled:opacity-60"
        >
          {pending ? "Verifying…" : "Verify and sign in"}
        </button>
        <button
          type="submit"
          value="privacy"
          disabled={pending}
          className="text-left text-sky-300 underline"
        >
          Verify an existing account for data rights
        </button>
        <Link href="/login" className="text-sky-300 underline">
          Request another code
        </Link>
      </form>
    </main>
  );
}
