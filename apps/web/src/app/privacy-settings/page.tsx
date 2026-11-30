import Link from "next/link";
import { redirect } from "next/navigation";
import { findSession } from "../../lib/auth-server";
import { DeleteAccountForm } from "./delete-account-form";

export default async function PrivacySettings() {
  if (!(await findSession())) redirect("/account");
  return (
    <main className="mx-auto grid max-w-xl gap-6 px-6 py-12">
      <Link className="text-sky-300 underline" href="/account">
        Back to account
      </Link>
      <h1 className="text-3xl font-semibold">Your data</h1>
      <section className="grid gap-2">
        <h2 className="text-xl font-semibold">Download your data</h2>
        <a
          className="text-sky-300 underline"
          href="/api/management/me/privacy/export"
          download
        >
          Download JSON
        </a>
      </section>
      <section className="grid gap-3">
        <h2 className="text-xl font-semibold">Delete your account</h2>
        <p>
          Your account is disabled immediately. After 30 days, Scoutly purges
          the account and tracked uploads. Shared application history and
          security audit records may be retained.
        </p>
        <DeleteAccountForm />
      </section>
    </main>
  );
}
