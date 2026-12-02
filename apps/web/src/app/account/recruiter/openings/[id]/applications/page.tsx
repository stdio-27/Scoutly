import { NextPage } from "../../../../../../components/next-page";
import { cursorPath, type CursorParams } from "../../../../../../lib/cursor";
import type { OpeningApplications } from "@scoutly/shared";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { apiBase, requireSession } from "../../../../../../lib/auth-server";
import {
  applicationNotices,
  applicationState,
  deadline,
  declineReasons,
} from "../../../../../../lib/applications";
import { blockClass } from "../../../../../../lib/management";
import { ReviewActions } from "./review-actions";

export default async function OpeningApplicationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: CursorParams;
}) {
  if ((await requireSession()).role !== "recruiter") redirect("/account");
  const { id } = await params;
  const response = await fetch(
    new URL(
      cursorPath(
        "/recruiter/openings/" + encodeURIComponent(id) + "/applications",
        (await searchParams).cursor,
      ),
      apiBase(),
    ),
    {
      headers: { cookie: (await cookies()).toString() },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (response.status === 401) redirect("/renew");
  if ([400, 403, 404].includes(response.status)) notFound();
  if (!response.ok) throw new Error("Could not load applications.");
  const { title, applications, responseRate }: OpeningApplications =
    await response.json();
  return (
    <main className="mx-auto grid max-w-4xl gap-5 px-6 py-10">
      <Link
        href="/account/recruiter/openings"
        className="text-sky-300 underline"
      >
        Back to your openings
      </Link>
      <header>
        <h1 className="break-words text-3xl font-semibold">
          {title} applications
        </h1>
        <p className="mt-2 text-slate-300">
          {responseRate.percent === null
            ? "No responses or due applications to measure yet."
            : responseRate.percent +
              "% on-time response rate · " +
              responseRate.onTime +
              " of " +
              responseRate.measured}
        </p>
      </header>
      {applications.length === 0 && <p>No applications have been submitted.</p>}
      {applications.map((application) => (
        <article key={application.id} className={blockClass}>
          <header>
            <h2 className="break-words text-xl font-semibold">
              {application.handle
                ? "@" + application.handle
                : "Applicant " + application.id.slice(0, 8)}
            </h2>
            {application.college && <p>{application.college}</p>}
            <p className="text-slate-300">
              {applicationState[application.state]} · {application.score}% match
              at submission · {application.attachedCoverage}% must-haves covered
              by attached proof
            </p>
          </header>
          <p>
            Response deadline{" "}
            <time dateTime={application.deadlineAt}>
              {deadline(application.deadlineAt)}
            </time>
          </p>
          {application.overdue && (
            <p role="status">The response deadline has passed.</p>
          )}
          {application.notice && (
            <p>{applicationNotices[application.notice.reason]}</p>
          )}
          {application.declineReason && (
            <p>Declined · {declineReasons[application.declineReason]}</p>
          )}
          {application.masked && (
            <p className="text-slate-300">
              Shortlist to see the applicant handle, college, note, and attached
              project titles.
            </p>
          )}
          {application.note && (
            <div>
              <h3 className="font-medium">Applicant note</h3>
              <p className="whitespace-pre-wrap break-words">
                {application.note}
              </p>
            </div>
          )}
          {application.evidenceChanged && (
            <p className="text-amber-200">
              Project changed since applying. The submitted proof is preserved.
            </p>
          )}
          <section aria-label="Submitted proof">
            <ul className="grid gap-3">
              {application.requirements.map(
                ({
                  requirementId,
                  skill,
                  kind,
                  proofExpected,
                  attachedCount,
                }) => {
                  const proofs = application.proofs.filter(
                    (item) => item.requirementId === requirementId,
                  );
                  return (
                    <li
                      key={requirementId}
                      className="grid gap-2 rounded border border-slate-700 p-3 break-words"
                    >
                      <h3 className="font-medium">
                        {skill} ·{" "}
                        {kind === "must" ? "Must have" : "Nice to have"}
                      </h3>
                      {proofExpected && (
                        <p className="whitespace-pre-wrap text-slate-300">
                          {proofExpected}
                        </p>
                      )}
                      <p className="text-sm">
                        {attachedCount === 0
                          ? "No proof attached"
                          : attachedCount +
                            (attachedCount === 1
                              ? " project attached"
                              : " projects attached")}
                      </p>
                      {proofs.map(({ id, project, changed }) => (
                        <div
                          key={id}
                          className="border-l border-slate-600 pl-3"
                        >
                          <p className="font-medium">{project.title}</p>
                          {changed && (
                            <p className="text-sm text-amber-200">
                              Project changed since applying
                            </p>
                          )}
                          {project.summary && (
                            <p className="whitespace-pre-wrap">
                              {project.summary}
                            </p>
                          )}
                          {project.links.map((link) => (
                            <a
                              key={link}
                              href={link}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 block break-all text-sky-300 underline"
                            >
                              {link}
                            </a>
                          ))}
                        </div>
                      ))}
                    </li>
                  );
                },
              )}
            </ul>
          </section>
          <ReviewActions application={application} />
        </article>
      ))}
      <NextPage cursor={response.headers.get("x-next-cursor")} />
    </main>
  );
}
