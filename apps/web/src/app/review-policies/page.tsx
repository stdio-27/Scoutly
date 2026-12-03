import { redirect } from "next/navigation";
import Link from "next/link";
import { findPolicyStatus, findSession } from "../../lib/auth-server";
import { LogoutButton } from "../account/logout-button";
import { PolicyForm } from "./policy-form";

export default async function ReviewPoliciesPage() {
  if (!(await findSession())) redirect("/account");
  const { versions, required } = await findPolicyStatus();
  if (!required) redirect("/account");
  return (
    <main className="mx-auto grid max-w-md gap-6 px-6 py-12">
      <h1 className="text-3xl font-semibold">Review the current policies</h1>
      <PolicyForm versions={versions} />
      <Link href="/privacy-settings" className="text-sky-300 underline">
        Manage your data
      </Link>
      <LogoutButton />
    </main>
  );
}
