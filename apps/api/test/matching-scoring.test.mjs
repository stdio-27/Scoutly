import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  eligibility,
  scoreMatch,
  scoreVersion,
} from "../dist/modules/matching/scoring.js";

const cases = JSON.parse(
  readFileSync(
    new URL("./fixtures/matching-golden.json", import.meta.url),
    "utf8",
  ),
);
const defaults = { proven: 1, claimed: 0.4, niceBonusPoints: 5 };

test.each(cases)("$name", ({ must, nice, score, mustCoverage }) => {
  const statuses = [...must, ...nice];
  const requirements = statuses.map((_, index) => ({
    id: "req-" + index,
    skillId: "skill-" + index,
    skill: "Skill " + index,
    kind: index < must.length ? "must" : "nice",
    proofExpected: "A working demo",
  }));
  const claims = new Set();
  const proof = new Map();
  for (const [index, state] of statuses.entries()) {
    const id = requirements[index].skillId;
    if (state !== "gap") claims.add(id);
    if (state === "proven")
      proof.set(id, [
        {
          projectId: "project-1",
          title: "Demo",
          links: ["https://example.test"],
        },
      ]);
  }
  const actual = scoreMatch(requirements, claims, proof, defaults);
  expect(actual).toMatchObject({ score, mustCoverage });
  expect(actual.breakdown.map(({ status }) => status)).toEqual(statuses);
  expect(
    actual.breakdown.map(({ status, evidence, suggestion }) => [
      status,
      evidence.length,
      suggestion?.includes("A working demo") ?? false,
    ]),
  ).toEqual(
    statuses.map((state) => [
      state,
      state === "proven" ? 1 : 0,
      state === "gap",
    ]),
  );
});

test("known mismatches are ineligible and absent eligibility fields prompt profile completion", () => {
  const opening = {
    eligibleGraduationYears: [2028],
    eligibleDepartments: ["Computing"],
  };
  expect(eligibility(opening, null)).toBe("complete_profile");
  expect(
    eligibility(opening, { graduationYear: null, department: "Computing" }),
  ).toBe("complete_profile");
  expect(eligibility(opening, { graduationYear: 2028, department: null })).toBe(
    "complete_profile",
  );
  expect(eligibility(opening, { graduationYear: 2029, department: null })).toBe(
    "ineligible",
  );
  expect(
    eligibility(opening, { graduationYear: 2028, department: " computing " }),
  ).toBe("eligible");
});

test("a legacy alias duplicate counts once and the must-have takes precedence", () => {
  const requirements = [
    { id: "nice", kind: "nice" },
    { id: "must", kind: "must" },
  ].map((item) => ({
    ...item,
    skillId: "same",
    skill: "JavaScript",
    proofExpected: "",
  }));
  const result = scoreMatch(
    requirements,
    new Set(["same"]),
    new Map(),
    defaults,
  );
  expect(result.score).toBe(4000);
  expect(result.breakdown).toHaveLength(1);
  expect(result.breakdown[0].requirementId).toBe("must");
});

test("score versions change for every scoring weight", () => {
  expect(scoreVersion(defaults)).toBe(scoreVersion({ ...defaults }));
  for (const [key, original] of Object.entries(defaults))
    expect(scoreVersion({ ...defaults, [key]: original / 2 })).not.toBe(
      scoreVersion(defaults),
    );
});
