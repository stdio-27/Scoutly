import { z } from "zod";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const requestOtpInput = z.object({
  email,
  intent: z.enum(["login", "student", "recruiter"]),
});
export const verifyOtpInput = z.object({
  email,
  acceptPolicies: z.literal(true),
  code: z.string().regex(/^\d{6}$/),
});

export function emailDomain(email: string) {
  return email.slice(email.lastIndexOf("@") + 1);
}
