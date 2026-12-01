import { AdminPanel } from "./admin-panel";
import { RecruiterPanel } from "./recruiter-panel";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "../../../lib/auth-server";
import { DepartmentForm } from "./department-form";

const labels = {
  student: "Student account",
  recruiter: "Recruiter account",
  college_admin: "College administration",
  platform_admin: "Platform administration",
};

export default async function RoleAccountPage({
  params,
}: {
  params: Promise<{ role: string }>;
}) {
  const session = await requireSession();
  if ((await params).role !== session.role)
    redirect("/account/" + session.role);

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-3xl font-semibold">{labels[session.role]}</h1>
      {session.role === "platform_admin" && (
        <>
          <Link
            className="mt-4 block text-sky-300 underline"
            href="/account/moderation"
          >
            Moderation queue
          </Link>
          <AdminPanel />
        </>
      )}
      {session.role === "recruiter" && <RecruiterPanel />}
      {session.collegeEmailVerified && (
        <p className="mt-3 text-emerald-300">College email verified</p>
      )}
      {session.role === "student" && (
        <section className="mt-8 max-w-md">
          <Link
            href="/account/student/openings"
            className="mb-5 block text-sky-300 underline"
          >
            Browse openings
          </Link>
          <Link
            href="/account/student/applications"
            className="mb-5 block text-sky-300 underline"
          >
            My applications
          </Link>
          <Link
            href="/account/profile"
            className="mb-5 inline-block text-sky-300 underline"
          >
            Edit profile and projects
          </Link>
          <h2 className="text-xl font-semibold">Profile department</h2>
          <DepartmentForm
            confirmed={session.department}
            suggestion={session.departmentSuggestion}
          />
        </section>
      )}
    </main>
  );
}
