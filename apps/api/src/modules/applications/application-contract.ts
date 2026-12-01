import { z } from "zod";
import { cleanPlainText } from "../../security/plain-text";
import { breakdownSchema } from "../matching/matching-contract";
import { contactConsentText } from "../contacts/contact-contract";

export const consent = {
  version: "opening-proof-sharing-v1",
  text: "I agree to share this application and the proof I attach with the recruiter who owns this opening. My full profile remains governed by its visibility settings.",
};

export const openStates = ["submitted", "shortlisted", "invited"] as const;
export const state = z.enum([
  ...openStates,
  "declined",
  "withdrawn",
  "expired",
  "connected",
]);
export const declineReason = z.enum([
  "skills_gap",
  "role_filled",
  "not_a_fit",
  "other",
]);
export const systemReason = z.enum([
  "deadline",
  "opening_closed",
  "opening_filled",
  "invite_expired",
]);
const status = z.enum(["proven", "claimed", "gap"]);
const note = z.string().trim().max(300).overwrite(cleanPlainText);
const timestamp = z.iso.datetime();
const uuid = z.uuid();

export const submitInput = z.strictObject({
  note: note.optional(),
  consent: z.literal(true),
  consentVersion: z.literal(consent.version),
  contactConsent: z.boolean().optional(),
  proofs: z
    .array(z.strictObject({ projectId: uuid, requirementId: uuid }))
    .min(1)
    .max(120),
});
export const reviewInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("shortlist") }),
  z.strictObject({ action: z.literal("invite") }),
  z.strictObject({
    action: z.literal("decline"),
    reason: declineReason,
    note: note.optional(),
  }),
]);

const evidence = z.object({
  projectId: uuid,
  title: z.string(),
  links: z.array(z.string()),
});
const brief = z.object({
  requirementId: uuid,
  skill: z.string(),
  kind: z.enum(["must", "nice"]),
  proofExpected: z.string(),
});
export const requirementSummary = z.array(
  brief.extend({ attachedCount: z.number().int().nonnegative() }),
);
export const projectSnapshot = z.object({
  title: z.string(),
  summary: z.string(),
  links: z.array(z.string()),
});
export const applicationOptions = z.object({
  openingId: uuid,
  title: z.string(),
  blindFirst: z.boolean(),
  completeProfile: z.boolean(),
  openLimit: z.number().int(),
  openCount: z.number().int(),
  minimumCoverage: z.number(),
  existingId: uuid.nullable(),
  consent: z.object({ version: z.string(), text: z.string() }),
  contactConsentText: z.literal(contactConsentText),
  requirements: z.array(brief.extend({ status, evidence: z.array(evidence) })),
});
const notice = z.object({ at: timestamp, reason: systemReason });
const base = z.object({
  id: uuid,
  openingId: uuid,
  openingTitle: z.string(),
  state,
  submittedAt: timestamp,
  deadlineAt: timestamp,
  respondedAt: timestamp.nullable(),
  declineReason: declineReason.nullable(),
  declineNote: z.string().nullable(),
  overdue: z.boolean(),
  notice: notice.nullable(),
});
export const studentApplication = base.extend({
  note: z.string().nullable(),
  consentAt: timestamp,
  consentVersion: z.string(),
  consentText: z.string(),
  score: z.number(),
  scoreVersion: z.string(),
  attachedCoverage: z.number(),
  matchBreakdown: breakdownSchema,
  requirements: requirementSummary,
});
const recruiterApplication = base.extend({
  masked: z.boolean(),
  handle: z.string().nullable(),
  college: z.string().nullable(),
  note: z.string().nullable(),
  score: z.number(),
  scoreVersion: z.string(),
  attachedCoverage: z.number(),
  evidenceChanged: z.boolean(),
  requirements: requirementSummary,
  proofs: z
    .array(
      z.object({
        id: uuid,
        requirementId: uuid,
        project: projectSnapshot,
        changed: z.boolean(),
      }),
    )
    .describe(
      "Hidden before shortlist for blind-first applications. After shortlist, blind-first proof includes project titles and change indicators.",
    ),
  allowedActions: z.array(z.enum(["shortlist", "invite", "decline"])),
});
export const recruiterApplications = z.object({
  title: z.string(),
  responseRate: z.object({
    onTime: z.number().int(),
    measured: z.number().int(),
    percent: z.number().nullable(),
  }),
  applications: z.array(recruiterApplication),
});
export const actionResult = z.object({ id: uuid, state });
