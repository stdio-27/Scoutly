import { expect, test } from "vitest";
import {
  openingInput,
  publishProblems,
} from "../dist/modules/openings/opening-input.js";

const now = new Date("2026-11-27T00:00:00Z");
const input = { title: "Tooling internship", type: "internship" };
const ready = {
  payMin: 5000.25,
  payMax: 7500.5,
  payCurrency: "inr",
  payPeriod: "month",
  responseDeadlineDays: 7,
  requirements: [
    {
      skill: "TypeScript",
      kind: "must",
      proofExpected: "A working CLI with tests",
    },
  ],
};

function problems(overrides = {}) {
  const fields = openingInput.parse({ ...input, ...overrides });
  return publishProblems(
    {
      ...fields,
      closesAt: fields.closesAt ? new Date(fields.closesAt) : null,
    },
    90,
    now,
  );
}

test("requires pay, response deadline, and must-have proof before publishing", () => {
  expect(problems()).toEqual([
    expect.stringContaining("pay range"),
    expect.stringContaining("response deadline"),
    expect.stringContaining("must-have"),
  ]);
  expect(problems(ready)).toEqual([]);
  expect(
    problems({
      ...ready,
      payMin: null,
      payMax: null,
      payCurrency: null,
      payPeriod: null,
      payIsZero: true,
    }),
  ).toEqual([]);
});

test("rejects inconsistent pay, expired closes, and non-qualifying proof", () => {
  for (const pay of [
    { payMin: 8000 },
    { payMax: 0 },
    { payCurrency: null },
    { payPeriod: null },
    { payIsZero: true },
  ]) {
    expect(problems({ ...ready, ...pay })).toEqual([
      expect.stringContaining("pay range"),
    ]);
  }
  expect(
    problems({
      ...ready,
      responseDeadlineDays: 91,
      closesAt: now.toISOString(),
    }),
  ).toEqual([
    expect.stringContaining("response deadline"),
    expect.stringContaining("closing time"),
  ]);
  for (const requirement of [
    { kind: "nice", proofExpected: "A demo" },
    { kind: "must", proofExpected: "  " },
  ]) {
    expect(
      problems({ ...ready, requirements: [{ skill: "Go", ...requirement }] }),
    ).toEqual([expect.stringContaining("must-have")]);
  }
});

test("normalizes currency and rejects duplicate skills and fractions of a cent", () => {
  expect(openingInput.parse({ ...input, ...ready }).payCurrency).toBe("INR");
  expect(
    openingInput.safeParse({ ...input, ...ready, payMin: 1.005 }).success,
  ).toBe(false);
  expect(
    openingInput.safeParse({
      ...input,
      requirements: [
        { skill: " TypeScript ", kind: "must" },
        { skill: "typescript", kind: "nice" },
      ],
    }).success,
  ).toBe(false);
});
