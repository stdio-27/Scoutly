"use client";
import { browserApi } from "../../lib/browser-api";
import { type FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

export default function LoginPage() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [intent, setIntent] = useState<"login" | "student" | "recruiter">(
    "login",
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email")).trim();
    if (intent !== "login" && data.get("age-confirmed") !== "on") {
      setError("Confirm that you are 18 or older.");
      return;
    }
    setError("");
    setPending(true);
    try {
      const { response } = await browserApi("auth").POST("/auth/request", {
        body: {
          email,
          intent,
          ...(intent === "login" ? {} : { ageConfirmed: true as const }),
        },
      });
      if (response.status === 503) {
        setError("Sign-in is temporarily unavailable. Try again shortly.");
        setPending(false);
        return;
      }
      if (!response.ok) throw new Error();
      sessionStorage.setItem("scoutly-sign-in-email", email);
      router.push("/verify");
    } catch {
      setError("Could not request a code. Try again.");
      setPending(false);
    }
  }

  return (
    <main className="mx-auto max-w-md px-6 py-16">
      <h1 className="text-3xl font-semibold">Sign in to Scoutly</h1>
      <form onSubmit={submit} className="mt-8 grid gap-5">
        <label className="grid gap-2">
          Email
          <input
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={254}
            className="rounded border border-slate-600 bg-slate-900 p-3"
          />
        </label>
        <div className="grid gap-2">
          <label htmlFor="account-intent">Account</label>
          <select
            id="account-intent"
            name="intent"
            value={intent}
            onChange={(event) => {
              const selected = event.target.value;
              if (
                selected === "login" ||
                selected === "student" ||
                selected === "recruiter"
              )
                setIntent(selected);
            }}
            className="rounded border border-slate-600 bg-slate-900 p-3"
          >
            <option value="login">Sign in to an existing account</option>
            <option value="student">Sign up with a college email</option>
            <option value="recruiter">Sign up as a recruiter</option>
          </select>
        </div>
        {intent !== "login" && (
          <>
            <label className="flex items-center gap-2">
              <input name="age-confirmed" type="checkbox" required />I declare
              that I am 18 years of age or older.
            </label>
            <Link className="text-sky-300 underline" href="/policies">
              Read the terms and privacy notice
            </Link>
          </>
        )}
        {error && (
          <p role="alert" className="text-rose-300">
            {error}
          </p>
        )}
        <button
          disabled={pending}
          className="rounded bg-sky-300 p-3 font-medium text-slate-950 disabled:opacity-60"
        >
          {pending ? "Requesting code…" : "Email me a code"}
        </button>
      </form>
    </main>
  );
}
