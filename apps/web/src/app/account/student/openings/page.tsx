import { NextPage } from "../../../../components/next-page";
import { cursorPath, type CursorParams } from "../../../../lib/cursor";
import Link from "next/link";
import type { StudentMatchList } from "@scoutly/shared";
import { blockClass } from "../../../../lib/management";
import { openingLabels, payText, type Opening } from "../../../../lib/openings";
import { studentOpeningsResponse } from "./student-openings-response";
import { MatchNotice } from "./match-breakdown";

export default async function StudentOpeningsPage({
  searchParams,
}: {
  searchParams: CursorParams;
}) {
  const cursor = (await searchParams).cursor;
  const [response, matchesResponse] = await Promise.all([
    studentOpeningsResponse(cursorPath("/openings", cursor)),
    studentOpeningsResponse(cursorPath("/matches/openings", cursor)),
  ]);
  if (!response.ok || !matchesResponse.ok)
    throw new Error("Could not load openings");
  const openings: Opening[] = await response.json();
  const matches: StudentMatchList = await matchesResponse.json();
  const openingById = new Map(openings.map((opening) => [opening.id, opening]));
  const items = matches.flatMap((match) => {
    const opening = openingById.get(match.openingId);
    return opening ? [{ opening, match }] : [];
  });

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
      <NextPage cursor={response.headers.get("x-next-cursor")} />
    </main>
  );
}
