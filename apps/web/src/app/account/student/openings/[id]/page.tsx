import Link from "next/link";
import { notFound } from "next/navigation";
import { blockClass } from "../../../../../lib/management";
import {
  openingLabels,
  payText,
  type Opening,
} from "../../../../../lib/openings";
import { studentOpeningsResponse } from "../student-openings-response";

export default async function StudentOpeningPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const response = await studentOpeningsResponse((await params).id);
  if (response.status === 400 || response.status === 404) notFound();
  if (!response.ok) throw new Error("Could not load the opening");
  const opening: Opening = await response.json();
  const closingDate =
    opening.closesAt &&
    new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    }).format(new Date(opening.closesAt));

  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-6 py-10">
      <Link href="/account/student/openings" className="text-sky-300 underline">
        Back to openings
      </Link>
      <header>
        <h1 className="break-words text-3xl font-semibold">{opening.title}</h1>
        <p className="mt-1 text-slate-300">
          {[
            openingLabels[opening.type],
            payText(opening),
            opening.location,
            opening.remote ? "Remote" : null,
            opening.duration,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </header>
      {opening.first30Days && (
        <section className={blockClass}>
          <h2 className="text-xl font-semibold">First 30 days</h2>
          <p className="whitespace-pre-wrap break-words">
            {opening.first30Days}
          </p>
        </section>
      )}
      {opening.description && (
        <section className={blockClass}>
          <h2 className="text-xl font-semibold">About the opening</h2>
          <p className="whitespace-pre-wrap break-words">
            {opening.description}
          </p>
        </section>
      )}
      <section className={blockClass}>
        <h2 className="text-xl font-semibold">Skills and expected proof</h2>
        <ul className="grid gap-4">
          {opening.requirements.map(({ skill, kind, proofExpected }) => (
            <li key={skill} className="break-words">
              <h3 className="font-medium">
                {skill}{" "}
                <span className="ml-1 text-sm text-slate-300">
                  · {kind === "must" ? "Must have" : "Nice to have"}
                </span>
              </h3>
              {proofExpected && (
                <p className="whitespace-pre-wrap">{proofExpected}</p>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className={blockClass}>
        <h2 className="text-xl font-semibold">Eligibility and timing</h2>
        <dl className="grid gap-2">
          <div>
            <dt className="font-medium">Graduation years</dt>
            <dd>{opening.eligibleGraduationYears.join(", ") || "Any year"}</dd>
          </div>
          <div>
            <dt className="font-medium">Departments</dt>
            <dd>
              {opening.eligibleDepartments.join(", ") || "Any department"}
            </dd>
          </div>
          <div>
            <dt className="font-medium">Response deadline</dt>
            <dd>{opening.responseDeadlineDays} days</dd>
          </div>
          {closingDate && (
            <div>
              <dt className="font-medium">Applications close</dt>
              <dd>
                <time dateTime={opening.closesAt ?? undefined}>
                  {closingDate} IST
                </time>
              </dd>
            </div>
          )}
        </dl>
      </section>
    </main>
  );
}
