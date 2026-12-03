"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

export function DeleteAccountForm() {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (value !== "DELETE" || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/management/me/privacy/deletion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: value }),
      });
      if (!response.ok) throw new Error();
      setDone(true);
    } catch {
      setError("Could not schedule deletion. Try again.");
    }
    setBusy(false);
  }

  if (done)
    return (
      <p role="status">
        Your account is disabled and scheduled for deletion.{" "}
        <Link className="text-sky-300 underline" href="/login">
          Return to sign-in
        </Link>
      </p>
    );
  return (
    <form onSubmit={submit} className="grid gap-3">
      <label className="grid gap-2">
        Type DELETE to confirm
        <input
          className="rounded border border-slate-600 bg-slate-900 p-3"
          autoComplete="off"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
      <button
        className="justify-self-start rounded border border-rose-400 px-4 py-2 text-rose-200 disabled:opacity-50"
        type="submit"
        disabled={busy || value !== "DELETE"}
      >
        {busy ? "Scheduling…" : "Delete my account"}
      </button>
    </form>
  );
}
