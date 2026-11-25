import { z } from "zod";

const userId = z.uuid();

export const requestContextSchema = z.discriminatedUnion("role", [
  z.object({
    userId,
    role: z.enum(["student", "college_admin"]),
    collegeId: z.uuid(),
  }),
  z.object({
    userId,
    role: z.enum(["recruiter", "platform_admin"]),
    collegeId: z.null(),
  }),
]);

export type RequestContext = z.infer<typeof requestContextSchema>;
