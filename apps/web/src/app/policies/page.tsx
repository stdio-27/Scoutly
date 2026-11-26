import type { Metadata } from "next";

export const metadata: Metadata = { title: "Terms and privacy | Scoutly" };

export default function PoliciesPage() {
  return (
    <main className="mx-auto grid max-w-2xl gap-6 px-6 py-12">
      <h1 className="text-3xl font-semibold">Terms and privacy</h1>
      <section className="grid gap-2">
        <h2 className="text-xl font-semibold">Scoutly terms</h2>
        <p>
          Use Scoutly to share work you have permission to publish. Keep your
          account secure and respect other users and their work.
        </p>
      </section>
      <section className="grid gap-2">
        <h2 className="text-xl font-semibold">Privacy notice</h2>
        <p>
          Scoutly uses your email to sign you in and keeps your profile,
          projects, consent choices, and activity records to operate the
          service. Your profile visibility controls who can see the profile.
          Public profiles and published projects on them can be viewed without
          signing in.
        </p>
      </section>
    </main>
  );
}
