"use client";
import { type FormEvent, useState } from "react";

export function DepartmentForm({
  confirmed,
  suggestion,
}: {
  confirmed: string | null;
  suggestion: string | null;
}) {
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">(
    "idle",
  );

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { department } = Object.fromEntries(
      new FormData(event.currentTarget),
    );
    setStatus("saving");
    try {
      const response = await fetch("/api/auth/department", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ department }),
      });
      setStatus(response.ok ? "saved" : "error");
    } catch {
      setStatus("error");
    }
  }

  return (
    <form className="mt-4 grid gap-4" onSubmit={confirm}>
      {suggestion && status !== "saved" && (
        <p className="text-slate-300">
          Suggested from your college email. Confirm or edit it before saving.
        </p>
      )}
      <label className="grid gap-2">
        Department
        <input
          name="department"
          defaultValue={confirmed ?? suggestion ?? ""}
          required
          maxLength={100}
          className="rounded border border-slate-600 bg-slate-900 p-3"
        />
      </label>
      <button
        disabled={status === "saving"}
        className="rounded bg-sky-300 p-3 font-medium text-slate-950 disabled:opacity-60"
      >
        {status === "saving" ? "Saving…" : "Save department"}
      </button>
      {status === "saved" && (
        <p role="status" className="text-emerald-300">
          Department saved.
        </p>
      )}
      {status === "error" && (
        <p role="alert" className="text-rose-300">
          Could not save the department. Try again.
        </p>
      )}
    </form>
  );
}
