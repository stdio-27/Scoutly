import { NextPage } from "../../../../components/next-page";
import type { CursorParams } from "../../../../lib/cursor";
import Link from "next/link";
import type { StudentMatchList } from "@scoutly/shared";
import { blockClass } from "../../../../lib/management";
import { openingLabels, payText } from "../../../../lib/openings";
import { studentOpeningsResponse } from "./student-openings-response";
import { MatchNotice } from "./match-breakdown";

export default async function StudentOpeningsPage({
  searchParams,
}: {
  searchParams: CursorParams;
}) {
  const { cursor, limit } = await searchParams;
  const pageLimit =
    typeof limit === "string" &&
    /^[1-9]\d{0,2}$/.test(limit) &&
    Number(limit) <= 250
      ? limit
      : undefined;
  const query = new URLSearchParams({ includeOpening: "true" });
  if (typeof cursor === "string") query.set("cursor", cursor);
  if (pageLimit) query.set("limit", pageLimit);
  const response = await studentOpeningsResponse("/matches/openings?" + query);
  if (response.status === 400 && typeof cursor === "string")
    return (
      <main className="mx-auto grid max-w-3xl gap-5 px-6 py-10">
        <h1 className="text-3xl font-semibold">Openings for you</h1>
        <p>This page is no longer available.</p>
        <Link
          href="/account/student/openings"
          className="text-sky-300 underline"
        >
          Reload from the first page
        </Link>
      </main>
    );
  if (!response.ok) throw new Error("Could not load openings");
  const matches: StudentMatchList = await response.json();
  const items = matches.flatMap((match) =>
    match.opening ? [{ opening: match.opening, match }] : [],
  );

  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-6 py-10">
      <Link href="/account/student" className="text-sky-300 underline">
        Back to your account
      </Link>
      <h1 className="text-3xl font-semibold">Openings for you</h1>
      {items.length === 0 && (
        <p>No eligible openings are available right now.</p>
      )}
      {items.some(({ match }) => match.state === "complete_profile") && (
        <MatchNotice state="complete_profile" />
      )}
      {items.some(({ match }) => match.state === "pending") && (
        <MatchNotice state="pending" />
      )}
      {items.map(({ opening, match }) => (
        <article key={opening.id} className={blockClass}>
          <h2 className="break-words text-xl font-semibold">
            <Link
              className="text-sky-300 underline"
              href={"/account/student/openings/" + opening.id}
            >
              {opening.title}
            </Link>
          </h2>
          {match.score !== null && (
            <p className="font-medium text-sky-300">{match.score}% match</p>
          )}
          <p className="text-slate-300">
            {[
              openingLabels[opening.type],
              payText(opening),
              opening.location,
              opening.remote ? "Remote" : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {opening.first30Days && (
            <p className="line-clamp-2 whitespace-pre-wrap break-words">
              {opening.first30Days}
            </p>
          )}
        </article>
      ))}
      <NextPage
        cursor={response.headers.get("x-next-cursor")}
        limit={pageLimit}
      />
    </main>
  );
}
