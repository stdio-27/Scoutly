import { createHash } from "node:crypto";

export type Weights = {
  proven: number;
  claimed: number;
  niceBonusPoints: number;
};
export type Requirements = {
  id: string;
  skillId: string;
  skill: string;
  kind: "must" | "nice";
  proofExpected: string;
}[];
export type Proof = { projectId: string; title: string; links: string[] };
export type Eligibility = "eligible" | "complete_profile" | "ineligible";

// Bump when scoring rules or the supported evidence contract changes.
const rulesVersion = 1;
export function scoreVersion({ proven, claimed, niceBonusPoints }: Weights) {
  return createHash("sha256")
    .update(JSON.stringify([rulesVersion, proven, claimed, niceBonusPoints]))
    .digest("hex");
}

export function eligibility(
  opening: { eligibleGraduationYears: number[]; eligibleDepartments: string[] },
  profile: { graduationYear: number | null; department: string | null } | null,
): Eligibility {
  const year = profile?.graduationYear ?? null;
  const department = profile?.department?.trim().toLowerCase();
  if (
    (year !== null &&
      opening.eligibleGraduationYears.length > 0 &&
      !opening.eligibleGraduationYears.includes(year)) ||
    (department &&
      opening.eligibleDepartments.length > 0 &&
      !opening.eligibleDepartments.some(
        (name) => name.trim().toLowerCase() === department,
      ))
  )
    return "ineligible";
  return year === null || !department ? "complete_profile" : "eligible";
}

export function scoreMatch(
  requirements: Requirements,
  claims: ReadonlySet<string>,
  proofBySkill: ReadonlyMap<string, Proof[]>,
  weights: Weights,
) {
  const unique = new Map<string, Requirements[number]>();
  for (const requirement of requirements) {
    const current = unique.get(requirement.skillId);
    if (!current || (current.kind === "nice" && requirement.kind === "must"))
      unique.set(requirement.skillId, requirement);
  }
  let must = 0;
  let nice = 0;
  let mustSum = 0;
  let niceSum = 0;
  const breakdown = [...unique.values()].map(
    ({ id, skillId, skill, kind, proofExpected }) => {
      const evidence = proofBySkill.get(skillId) ?? [];
      const status =
        evidence.length > 0
          ? "proven"
          : claims.has(skillId)
            ? "claimed"
            : "gap";
      const weight =
        status === "proven"
          ? weights.proven
          : status === "claimed"
            ? weights.claimed
            : 0;
      if (kind === "must") {
        must++;
        mustSum += weight;
      } else {
        nice++;
        niceSum += weight;
      }
      return {
        requirementId: id,
        skill,
        kind,
        status,
        evidence,
        explanation:
          status === "proven"
            ? "A published project demonstrates " + skill + "."
            : status === "claimed"
              ? skill + " is listed on your profile."
              : "There is no published evidence or profile claim for " +
                skill +
                ".",
        suggestion:
          status === "gap"
            ? "Build and publish a small project demonstrating " +
              skill +
              (proofExpected
                ? ". Use this brief for what to show: " + proofExpected
                : ".")
            : null,
      };
    },
  );
  const coverage = must ? mustSum / must : 0;
  const mustCoverage = Math.round(coverage * 10000);
  const bonus =
    mustCoverage > 0 && nice > 0
      ? Math.min(
          weights.niceBonusPoints,
          weights.niceBonusPoints * (niceSum / nice),
        )
      : 0;
  return {
    score: Math.round(Math.min(100, coverage * 100 + bonus) * 100),
    mustCoverage,
    breakdown,
  };
}
