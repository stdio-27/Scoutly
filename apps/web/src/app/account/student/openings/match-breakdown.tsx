import type { StudentMatch } from "@scoutly/shared";
import Link from "next/link";
import { blockClass } from "../../../../lib/management";

export function MatchNotice({
  state,
}: {
  state: "complete_profile" | "pending";
}) {
  return state === "complete_profile" ? (
    <p role="status">
      Complete your profile with your graduation year and department to see your
      match.{" "}
      <Link className="text-sky-300 underline" href="/account/profile">
        Edit profile
      </Link>
    </p>
  ) : (
    <p role="status">Your match is being calculated. Check back shortly.</p>
  );
}

const statuses = {
  proven: { label: "Proven", color: "text-emerald-300" },
  claimed: { label: "Claimed", color: "text-sky-300" },
  gap: { label: "Gap", color: "text-amber-300" },
};

export function MatchBreakdown({ match }: { match: StudentMatch }) {
  return (
    <section className={blockClass} aria-labelledby="match-heading">
      <h2 id="match-heading" className="text-xl font-semibold">
        Your match
      </h2>
      {match.state !== "scored" ? (
        <MatchNotice state={match.state} />
      ) : (
        <>
          <p className="text-slate-200">
            <strong>{match.score}% match</strong> · {match.mustCoverage}%
            must-have coverage
          </p>
          <ul className="grid gap-4">
            {match.breakdown.map(
              ({
                requirementId,
                skill,
                kind,
                status,
                evidence,
                explanation,
                suggestion,
              }) => (
                <li key={requirementId} className="grid gap-1 break-words">
                  <h3 className="font-medium">
                    {skill}{" "}
                    <span className={statuses[status].color}>
                      {statuses[status].label}
                    </span>{" "}
                    <span className="text-sm text-slate-300">
                      · {kind === "must" ? "Must have" : "Nice to have"}
                    </span>
                  </h3>
                  <p>{explanation}</p>
                  {suggestion && <p className="text-slate-300">{suggestion}</p>}
                  {evidence.length > 0 && (
                    <ul className="grid gap-2">
                      {evidence.map((project) => (
                        <li
                          key={project.projectId}
                          className="rounded border border-slate-700 px-3 py-2"
                        >
                          <p className="font-medium">{project.title}</p>
                          {project.links.length > 0 && (
                            <ul className="grid gap-1">
                              {project.links.map((link) => (
                                <li key={link}>
                                  <a
                                    className="text-sky-300 underline"
                                    href={link}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    Evidence on {new URL(link).hostname}
                                  </a>
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ),
            )}
          </ul>
        </>
      )}
    </section>
  );
}
