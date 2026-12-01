import { z } from "zod";
import { cleanPlainText } from "../../security/plain-text";
import { handle } from "../profiles/profile-input";

const reportFields = {
  reason: z.enum([
    "harassment",
    "spam",
    "impersonation",
    "inappropriate",
    "other",
  ]),
  notes: z.string().trim().max(600).overwrite(cleanPlainText).default(""),
};
export const reportInput = z.discriminatedUnion("targetType", [
  z.strictObject({
    ...reportFields,
    targetType: z.literal("profile"),
    reference: handle,
  }),
  z.strictObject({
    ...reportFields,
    targetType: z.literal("opening"),
    reference: z.uuid(),
  }),
  z.strictObject({
    ...reportFields,
    targetType: z.literal("recruiter"),
    reference: z.uuid(),
  }),
]);
export const disposition = z.strictObject({
  status: z.enum(["reviewed", "dismissed"]),
});
export const reportEntry = z.object({
  id: z.uuid(),
  targetType: z.enum(["profile", "opening", "recruiter"]),
  target: z.string(),
  reason: reportFields.reason,
  notes: z.string(),
  createdAt: z.iso.datetime(),
});
