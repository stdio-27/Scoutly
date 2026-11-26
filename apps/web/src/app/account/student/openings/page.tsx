import Link from "next/link";
import { blockClass } from "../../../../lib/management";
import { openingLabels, payText, type Opening } from "../../../../lib/openings";
import { studentOpeningsResponse } from "./student-openings-response";

export default async function StudentOpeningsPage() {
  const response = await studentOpeningsResponse();
  if (!response.ok) throw new Error("Could not load openings");
  const openings: Opening[] = await response.json();

  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-6 py-10">
      <Link href="/account/student" className="text-sky-300 underline">
        Back to your account
      </Link>
      <h1 className="text-3xl font-semibold">Openings</h1>
      {openings.length === 0 && (
        <p>No eligible openings are available right now.</p>
      )}
      {openings.map((opening) => (
        <article key={opening.id} className={blockClass}>
          <h2 className="break-words text-xl font-semibold">
            <Link
              className="text-sky-300 underline"
              href={"/account/student/openings/" + opening.id}
            >
              {opening.title}
            </Link>
          </h2>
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
    </main>
  );
}
