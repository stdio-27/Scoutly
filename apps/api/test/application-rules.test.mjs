import { expect, test } from "vitest";
import {
  consent,
  submitInput,
} from "../dist/modules/applications/application-contract.js";
import {
  isOverdue,
  responseRate,
  reviewActions,
  validateAttachedProof,
  withoutContactText,
} from "../dist/modules/applications/application-rules.js";

function requireProof(requirementId, kind, projectIds) {
  return {
    requirementId,
    kind,
    evidence: projectIds.map((projectId) => ({ projectId })),
  };
}
const requirements = [
  requireProof("must-1", "must", ["project-1", "project-2"]),
  requireProof("must-2", "must", ["project-3"]),
  requireProof("nice", "nice", ["project-4"]),
];
const map = (requirementId, projectId) => ({ requirementId, projectId });

test("coverage counts distinct must-haves with attached current proof", () => {
  const two = [map("must-1", "project-1"), map("must-1", "project-2")];
  expect(validateAttachedProof(requirements, two, 0.5)).toMatchObject({
    coverage: 5000,
  });
  expect(validateAttachedProof(requirements, two, 0.51)).toHaveProperty(
    "error",
  );
  expect(
    validateAttachedProof(requirements, [map("nice", "project-4")], 0.5),
  ).toHaveProperty("error");
  expect(
    validateAttachedProof(requirements, [map("must-1", "project-3")], 0.5),
  ).toHaveProperty("error");
  expect(
    validateAttachedProof(requirements, [two[0], two[0]], 0.5),
  ).toHaveProperty("error");
  expect(
    validateAttachedProof(
      requirements,
      [...two, map("must-2", "project-3"), map("nice", "project-4")],
      0.5,
    ),
  ).toHaveProperty("error");
  expect(validateAttachedProof([], [two[0]], 0)).toHaveProperty("error");
});

test("blind review requires shortlist before inviting and due submissions cannot be reviewed", () => {
  expect(reviewActions("submitted", true, false, false)).toEqual([
    "shortlist",
    "decline",
  ]);
  expect(reviewActions("submitted", false, false, false)).toEqual([
    "shortlist",
    "invite",
    "decline",
  ]);
  expect(reviewActions("shortlisted", true, true, false)).toEqual([
    "invite",
    "decline",
  ]);
  expect(reviewActions("submitted", true, false, true)).toEqual([]);
  expect(reviewActions("expired", false, false, true)).toEqual([]);
});

test("response rate excludes opening closures, pending work, and withdrawals with no response", () => {
  const before = new Date(1000);
  const after = new Date(2000);
  const now = new Date(1500);
  const sample = { deadlineAt: before, respondedAt: null, systemReason: null };
  expect(isOverdue({ ...sample, state: "submitted" }, before)).toBe(true);
  const rows = [
    { ...sample, state: "expired", systemReason: "deadline" },
    { ...sample, state: "shortlisted", respondedAt: new Date(999) },
    {
      ...sample,
      state: "expired",
      respondedAt: new Date(999),
      systemReason: "opening_closed",
    },
    { ...sample, state: "expired", systemReason: "opening_filled" },
    { ...sample, state: "withdrawn" },
    { ...sample, state: "submitted", deadlineAt: after },
  ];
  expect(responseRate(rows, now)).toEqual({
    onTime: 1,
    measured: 2,
    percent: 50,
  });
  expect(responseRate(rows.slice(2), now)).toEqual({
    onTime: 0,
    measured: 0,
    percent: null,
  });
});

test("validates consent and note size without interpreting HTML, and masks direct contact text for recruiters", () => {
  const id = "10000000-0000-4000-8000-000000000000";
  const body = {
    consent: true,
    consentVersion: consent.version,
    proofs: [map(id, id)],
    note: "<b>Plain text</b>",
  };
  expect(submitInput.parse(body).note).toBe(body.note);
  expect(
    submitInput.safeParse({ ...body, note: "x".repeat(301) }).success,
  ).toBe(false);
  expect(submitInput.safeParse({ ...body, consent: false }).success).toBe(
    false,
  );
  expect(
    withoutContactText(
      "<b>Plain text</b> person@campus.test +91 98765 43210 https://www.linkedin.com/in/profile",
    ),
  ).toBe(
    "<b>Plain text</b> [contact hidden] [contact hidden] [contact hidden]",
  );
});
