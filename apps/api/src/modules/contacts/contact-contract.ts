import { z } from "zod";
import { cleanPlainText } from "../../security/plain-text";

export const contactConsentText =
  "I agree to exchange the contact details we each choose to share if we both accept this request. Shared details can be revoked, but details already revealed cannot be un-seen.";
export const contactRole = z.enum(["student", "recruiter"]);
export const contactState = z.enum([
  "pending",
  "accepted",
  "declined",
  "expired",
  "withdrawn",
]);
const message = z
  .string()
  .trim()
  .max(500)
  .overwrite(cleanPlainText)
  .default("");
export const recruiterOutreach = z.strictObject({
  handle: z.string().trim().min(1).max(100),
  message,
  consent: z.literal(true),
});
export const studentOutreach = z.strictObject({
  openingId: z.uuid(),
  message,
  consent: z.literal(true),
});
export const contactDecision = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("accept"),
    consent: z.literal(true).optional(),
  }),
  z.strictObject({ action: z.enum(["decline", "withdraw"]) }),
]);
export const contactConsent = z.strictObject({ consent: z.boolean() });
const linkedin = z
  .url({ protocol: /^https$/, hostname: /^(www\.)?linkedin\.com$/i })
  .refine(
    (value) => /^\/in\/[\w%.-]+\/?$/.test(new URL(value).pathname),
    "Enter a LinkedIn profile URL",
  )
  .transform((value) => {
    const url = new URL(value);
    return url.origin + url.pathname;
  });
export const preferenceInput = z.strictObject({
  shareEmail: z.boolean(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{7,24}$/)
    .nullable(),
  linkedin: linkedin.nullable(),
});
export const preferenceView = z.object({
  shareEmail: z.boolean(),
  phone: z.string().nullable(),
  linkedin: z.string().nullable(),
});
export const revealedContact = z.object({
  email: z.email().nullable(),
  phone: z.string().nullable(),
  linkedin: z.string().nullable(),
});
export const requestView = z.object({
  id: z.uuid(),
  openingId: z.uuid().nullable(),
  applicationId: z.uuid().nullable(),
  initiatedBy: contactRole,
  state: contactState,
  message: z.string(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  myConsent: z.boolean(),
  canReveal: z.boolean(),
  blocked: z.boolean().optional(),
  counterpartyLabel: z.string().nullable().optional(),
});
export const savedStudent = z.object({ handle: z.string() });
export const activity = z.object({
  organizationId: z.uuid(),
  organization: z.string(),
  views: z.number().int(),
  contacts: z.number().int(),
});
