import type { SavedStudents } from "@scoutly/shared";
import Link from "next/link";
import { redirect } from "next/navigation";
import { accountApi } from "../../../../lib/account-api";
import { requireSession } from "../../../../lib/auth-server";
import { SaveStudentButton } from "./save-student-button";

export default async function SavedStudentsPage() {
  if ((await requireSession()).role !== "recruiter") redirect("/account");
  const students = await accountApi<SavedStudents>(
    "/me/contacts/saved-students",
  );
  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-6 py-10">
      <Link
        className="text-sky-300 underline"
        href="/account/recruiter/discovery"
      >
        Back to discovery
      </Link>
      <h1 className="text-3xl font-semibold">Saved students</h1>
      {!students.length && <p>No saved students are visible.</p>}
      <ul className="grid gap-3">
        {students.map(({ handle }) => (
          <li
            className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-700 p-3"
            key={handle}
          >
            <Link
              href={
                "/account/recruiter/discovery/" + encodeURIComponent(handle)
              }
              className="text-sky-300 underline"
            >
              @{handle}
            </Link>
            <SaveStudentButton handle={handle} saved />
          </li>
        ))}
      </ul>
    </main>
  );
}
