import { cookies } from "next/headers";
import Link from "next/link";
import { ReportAction } from "../../../../../components/report-action";
import { notFound, redirect } from "next/navigation";
import { apiBase, requireSession } from "../../../../../lib/auth-server";
import { blockClass } from "../../../../../lib/management";
import { accountApi } from "../../../../../lib/account-api";
import type { SavedStudents } from "@scoutly/shared";
import { OutreachForm } from "../../../contacts/outreach-form";
import { SaveStudentButton } from "../../saved-students/save-student-button";

type Profile = {
  handle: string;
  headline: string;
  bio: string;
  department: string | null;
  graduationYear: number | null;
  skills: string[];
  projects: { id: string; title: string; description: string }[];
};

export default async function StudentDiscoveryDetail({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  if ((await requireSession()).role !== "recruiter") redirect("/account");
  const { handle } = await params;
  const response = await fetch(
    new URL("/recruiter/students/" + encodeURIComponent(handle), apiBase()),
    {
      headers: { cookie: (await cookies()).toString() },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (response.status === 403) redirect("/account/recruiter");
  if (response.status === 404 || response.status === 400) notFound();
  if (!response.ok) throw new Error("Could not load student profile");
  const profile: Profile = await response.json();
  const saved = await accountApi<SavedStudents>("/me/contacts/saved-students");
  const details = [profile.department, profile.graduationYear]
    .filter(Boolean)
    .join(" · ");
  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-6 py-10">
      <Link
        href="/account/recruiter/discovery"
        className="text-sky-300 underline"
      >
        Back to discovery
      </Link>
      <header>
        <h1 className="break-words text-3xl font-semibold">
          {profile.headline || "@" + profile.handle}
        </h1>
        <p className="mt-1 text-slate-300">{details}</p>
      </header>
      <SaveStudentButton
        handle={profile.handle}
        saved={saved.some((item) => item.handle === profile.handle)}
      />
      <Link
        href="/account/recruiter/saved-students"
        className="text-sky-300 underline"
      >
        Saved students
      </Link>
      <OutreachForm target={{ handle: profile.handle }} />
      {profile.bio && (
        <p className="whitespace-pre-wrap break-words">{profile.bio}</p>
      )}
      {profile.skills.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">Skills</h2>
          <ul className="flex flex-wrap gap-2">
            {profile.skills.map((skill) => (
              <li key={skill} className="rounded bg-slate-800 px-2 py-1">
                {skill}
              </li>
            ))}
          </ul>
        </section>
      )}
      {profile.projects.length > 0 && (
        <section className="grid gap-3">
          <h2 className="text-lg font-semibold">Published projects</h2>
          {profile.projects.map((project) => (
            <article key={project.id} className={blockClass}>
              <h3 className="font-medium">{project.title}</h3>
              <p className="whitespace-pre-wrap break-words text-slate-300">
                {project.description}
              </p>
            </article>
          ))}
        </section>
      )}
      <ReportAction targetType="profile" reference={profile.handle} />
    </main>
  );
}
