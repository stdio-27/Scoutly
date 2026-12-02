import { z } from "zod";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const version = z.string().regex(/^[\w.-]{1,40}$/);
export const policyVersions = z.strictObject({
  terms: version,
  privacy: version,
});
export type PolicyVersions = z.infer<typeof policyVersions>;
export const policyConsentInput = z.strictObject({
  acceptPolicies: z.literal(true),
  policyVersions,
});

export const requestOtpInput = z.discriminatedUnion("intent", [
  z.object({ email, intent: z.literal("login") }),
  z.object({
    email,
    intent: z.enum(["student", "recruiter"]),
    ageConfirmed: z.literal(true),
  }),
]);
export const verifyOtpInput = z.object({
  email,
  acceptPolicies: z.literal(true),
  policyVersions: policyVersions.optional(),
  code: z.string().regex(/^\d{6}$/),
});

export function emailDomain(email: string) {
  return email.slice(email.lastIndexOf("@") + 1);
}
