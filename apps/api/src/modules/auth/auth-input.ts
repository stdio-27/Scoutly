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

export const requestOtpInput = z.object({
  email,
  intent: z.enum(["login", "student", "recruiter"]),
});
export const verifyOtpInput = z.object({
  email,
  acceptPolicies: z.literal(true),
  policyVersions: policyVersions.optional(),
  code: z.string().regex(/^\d{6}$/),
});

export function emailDomain(email: string) {
  return email.slice(email.lastIndexOf("@") + 1);
}
