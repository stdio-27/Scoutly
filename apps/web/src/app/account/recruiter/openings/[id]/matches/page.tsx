import type { OpeningRanking } from "@scoutly/shared";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { apiBase, requireSession } from "../../../../../../lib/auth-server";
import { blockClass } from "../../../../../../lib/management";

export default async function RecruiterOpeningMatches({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ cursor?: string | string[] }>;
}) {
  if ((await requireSession()).role !== "recruiter") redirect("/account");
  const { id } = await params;
  const { cursor } = await searchParams;
  const path =
    "/account/recruiter/openings/" + encodeURIComponent(id) + "/matches";
  const url = new URL(
    "/recruiter/openings/" + encodeURIComponent(id) + "/matches",
    apiBase(),
  );
  if (typeof cursor === "string") url.searchParams.set("cursor", cursor);
  const response = await fetch(url, {
    headers: { cookie: (await cookies()).toString() },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (response.status === 401) redirect("/renew");
  if (response.status === 403 || response.status === 404) notFound();
  if (response.status === 400 && typeof cursor === "string") redirect(path);
  if (!response.ok) throw new Error("Could not load ranked matches");
  const page: OpeningRanking = await response.json();

  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-6 py-10">
      <Link
        href="/account/recruiter/openings"
        className="text-sky-300 underline"
      >
        Back to your openings
      </Link>
      <h1 className="text-3xl font-semibold">Ranked matches</h1>
      {page.blindFirst && (
        <p>Blind-first review hides student handles and colleges.</p>
      )}
      {page.items.length === 0 && (
        <p>No ranked matches are available right now.</p>
      )}
      <ul className="grid gap-4">
        {page.items.map((candidate) => (
          <li key={candidate.id} className={blockClass}>
            <h2 className="break-words font-semibold">
              {candidate.handle
                ? "@" + candidate.handle
                : "Candidate " + candidate.id.slice(0, 8)}
            </h2>
            {candidate.college && <p>{candidate.college}</p>}
            <p>
              {candidate.score}% match · {candidate.mustCoverage}% must-have
              coverage
            </p>
          </li>
        ))}
      </ul>
      {page.nextCursor && (
        <Link
          className="text-sky-300 underline"
          href={path + "?cursor=" + encodeURIComponent(page.nextCursor)}
        >
          Next page
        </Link>
      )}
    </main>
  );
}
