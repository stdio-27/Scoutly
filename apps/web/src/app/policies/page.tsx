import type { Metadata } from "next";
import { apiBase, type PolicyVersions } from "../../lib/auth-server";

export const metadata: Metadata = { title: "Terms and privacy | Scoutly" };

export default async function PoliciesPage() {
  const response = await fetch(new URL("/auth/policies", apiBase()), {
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Could not load policy versions");
  const versions: PolicyVersions & { grievanceEmail: string } =
    await response.json();
  return (
    <main className="mx-auto grid max-w-2xl gap-6 px-6 py-12">
      <h1 className="text-3xl font-semibold">Terms and privacy</h1>
      <section className="grid gap-2">
        <h2 className="text-xl font-semibold">
          Scoutly terms · {versions.terms}
        </h2>
        <p>
          Use Scoutly to share work you have permission to publish. Keep your
          account secure and respect other users and their work.
        </p>
      </section>
      <section className="grid gap-2">
        <h2 className="text-xl font-semibold">
          Privacy notice · {versions.privacy}
        </h2>
        <h3 className="font-semibold">Why Scoutly uses your data</h3>
        <p>
          We use your email to sign you in, verify eligible college addresses
          and deliver notices. Profiles, projects and application evidence
          support matching and recruitment. We use consent and activity records
          to enforce sharing settings, investigate reports and secure the
          service.
        </p>
        <p>
          Your visibility setting controls profile discovery. Anyone can view
          public profiles and their published projects. Applying shares the
          proof you submit with the opening’s recruiter. Sharing contact details
          requires a separate mutual agreement.
        </p>
        <h3 className="font-semibold">How long Scoutly keeps data</h3>
        <p>
          Sign-in codes expire after 10 minutes. Sessions expire after 7 days.
          Unverified uploads expire after 24 hours. Account details, uploads and
          consent history are kept while you have an account.
        </p>
        <p>
          Deleting your account disables access immediately. Scoutly schedules
          removal of account records and tracked files after 30 days. Other
          participants can keep eligible application history with the deleted
          account detached. Restricted security audit records may remain for
          incident review without an active account link. Scoutly currently has
          no automatic expiry for these audit records.
        </p>
        <h3 className="font-semibold">Privacy requests and grievances</h3>
        <p>
          Use Your data in account settings to export your data or request
          deletion.
        </p>
        <p>
          For a privacy grievance, email{" "}
          <a
            className="text-sky-300 underline"
            href={"mailto:" + versions.grievanceEmail}
          >
            {versions.grievanceEmail}
          </a>
          .
        </p>
      </section>
    </main>
  );
}
