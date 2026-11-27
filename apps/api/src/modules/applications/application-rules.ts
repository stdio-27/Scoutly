import type { z } from "zod";
import {
  openStates,
  type reviewInput,
  type state,
} from "./application-contract";

type State = z.infer<typeof state>;
type ReviewAction = z.infer<typeof reviewInput>["action"];

export function reviewActions(
  current: State,
  blind: boolean,
  wasShortlisted: boolean,
  overdue: boolean,
): ReviewAction[] {
  if (overdue || !isOpen(current)) return [];
  if (current === "submitted")
    return blind && !wasShortlisted
      ? ["shortlist", "decline"]
      : ["shortlist", "invite", "decline"];
  return current === "shortlisted" ? ["invite", "decline"] : ["decline"];
}

export function isOpen(current: State) {
  return openStates.some((value) => value === current);
}

export function isOverdue(row: { state: State; deadlineAt: Date }, now: Date) {
  return row.state === "submitted" && row.deadlineAt <= now;
}

export function withoutContactText(text: string) {
  return text
    .replace(
      /\b[\w.!#$%&'*+/=?^_`{|}~-]+@[a-z\d.-]+\.[a-z]{2,}\b/gi,
      "[contact hidden]",
    )
    .replace(
      /(?:https?:\/\/)?(?:[a-z\d-]+\.)?(?:linkedin\.com\/in\/|wa\.me\/|t\.me\/|api\.whatsapp\.com\/)[^\s<>"']+/gi,
      "[contact hidden]",
    )
    .replace(/(?<![\w.])\+?\d[\d .()-]{5,25}\d(?![\w.])/g, (value) => {
      const digits = value.replace(/\D/g, "").length;
      return digits >= 7 && digits <= 15 ? "[contact hidden]" : value;
    });
}

export function responseRate(
  rows: {
    state: State;
    deadlineAt: Date;
    respondedAt: Date | null;
    systemReason: string | null;
  }[],
  now: Date,
) {
  let onTime = 0;
  let measured = 0;
  for (const row of rows) {
    if (
      row.systemReason === "opening_closed" ||
      row.systemReason === "opening_filled"
    )
      continue;
    if (row.state === "withdrawn" && !row.respondedAt) continue;
    if (!row.respondedAt && row.deadlineAt > now) continue;
    measured++;
    if (row.respondedAt && row.respondedAt < row.deadlineAt) onTime++;
  }
  return {
    onTime,
    measured,
    percent: measured === 0 ? null : Math.round((onTime * 100) / measured),
  };
}

type Mapping = { projectId: string; requirementId: string };
type Proofable = {
  requirementId: string;
  kind: "must" | "nice";
  evidence: { projectId: string }[];
};

export function validateAttachedProof(
  requirements: Proofable[],
  proofs: Mapping[],
  minimumCoverage: number,
) {
  const byId = new Map(
    requirements.map((requirement) => [requirement.requirementId, requirement]),
  );
  const distinct = new Set(proofs.map(({ projectId }) => projectId));
  if (distinct.size < 1 || distinct.size > 3)
    return {
      error: "Choose between one and three published projects.",
    } as const;
  const count = new Map<string, number>();
  const seen = new Set<string>();
  for (const { requirementId, projectId } of proofs) {
    const key = requirementId + "/" + projectId;
    if (seen.has(key))
      return {
        error: "A project can be attached to a requirement only once.",
      } as const;
    seen.add(key);
    if (
      !byId
        .get(requirementId)
        ?.evidence.some((item) => item.projectId === projectId)
    )
      return {
        error:
          "Every attached project must provide current proof for the selected requirement.",
      } as const;
    count.set(requirementId, (count.get(requirementId) ?? 0) + 1);
  }
  const must = requirements.filter(({ kind }) => kind === "must");
  const coverage = must.length
    ? must.filter(({ requirementId }) => count.has(requirementId)).length /
      must.length
    : 0;
  if (!must.length || coverage < minimumCoverage)
    return {
      error:
        "Attach proof for at least " +
        minimumCoverage * 100 +
        "% of the must-have requirements.",
    } as const;
  return { coverage: Math.round(coverage * 10000), count } as const;
}
