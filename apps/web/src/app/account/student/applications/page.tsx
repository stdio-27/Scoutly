import { NextPage } from "../../../../components/next-page";
import { cursorPath, type CursorParams } from "../../../../lib/cursor";
import type { StudentApplications } from "@scoutly/shared";
import Link from "next/link";
import {
  applicationNotices,
  applicationState,
  deadline,
  declineReasons,
} from "../../../../lib/applications";
import { blockClass } from "../../../../lib/management";
import { studentOpeningsResponse } from "../openings/student-openings-response";
import { WithdrawButton } from "./withdraw-button";

export default async function StudentApplicationsPage({
  searchParams,
}: {
  searchParams: CursorParams;
}) {
  const response = await studentOpeningsResponse(
    cursorPath("/me/applications", (await searchParams).cursor),
  );
  if (!response.ok) throw new Error("Could not load your applications.");
  const applications: StudentApplications = await response.json();
  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-6 py-10">
      <Link className="text-sky-300 underline" href="/account/student">
        Back to your account
      </Link>
      <h1 className="text-3xl font-semibold">My applications</h1>
      {applications.length === 0 && (
        <p>
          You have no applications yet.{" "}
          <Link
            className="text-sky-300 underline"
            href="/account/student/openings"
          >
            Browse openings
          </Link>
        </p>
      )}
      {applications.map((application) => (
        <article key={application.id} className={blockClass}>
          <h2 className="break-words text-xl font-semibold">
            {application.openingTitle}
          </h2>
          <p className="font-medium">{applicationState[application.state]}</p>
          {(application.state === "invited" ||
            application.state === "connected") && (
            <Link href="/account/contacts" className="text-sky-300 underline">
              Open contact requests
            </Link>
          )}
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
            <p className="rounded border border-slate-600 p-3">
              {applicationNotices[application.notice.reason]}
            </p>
          )}
          {application.declineReason && (
            <div>
              <p>Reason given · {declineReasons[application.declineReason]}</p>
              {application.declineNote && (
                <p className="whitespace-pre-wrap break-words text-slate-300">
                  {application.declineNote}
                </p>
              )}
            </div>
          )}
          {application.note && (
            <div>
              <p className="font-medium">Your note</p>
              <p className="whitespace-pre-wrap break-words">
                {application.note}
              </p>
            </div>
          )}
          {!application.overdue &&
            ["submitted", "shortlisted", "invited"].includes(
              application.state,
            ) && <WithdrawButton id={application.id} />}
        </article>
      ))}
      <NextPage cursor={response.headers.get("x-next-cursor")} />
    </main>
  );
}
