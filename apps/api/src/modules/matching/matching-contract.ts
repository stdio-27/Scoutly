import { z } from "zod";
export const breakdownSchema = z.array(
  z.object({
    requirementId: z.uuid(),
    skill: z.string(),
    kind: z.enum(["must", "nice"]),
    status: z.enum(["proven", "claimed", "gap"]),
    explanation: z.string(),
    suggestion: z.string().nullable(),
    evidence: z.array(
      z.object({
        projectId: z.uuid(),
        title: z.string(),
        links: z.array(z.url({ protocol: /^https?$/ })),
      }),
    ),
  }),
);
export const studentMatchSchema = z.object({
  openingId: z.uuid(),
  state: z.enum(["complete_profile", "pending", "scored"]),
  scoreVersion: z.string(),
  score: z.number().nullable(),
  mustCoverage: z.number().nullable(),
  breakdown: breakdownSchema,
});
export const studentMatchesSchema = z.array(
  studentMatchSchema.pick({ openingId: true, state: true, score: true }),
);
export const rankingSchema = z.object({
  scoreVersion: z.string(),
  blindFirst: z.boolean(),
  items: z.array(
    z.object({
      id: z.uuid(),
      handle: z.string().nullable(),
      college: z.string().nullable(),
      score: z.number(),
      mustCoverage: z.number(),
    }),
  ),
  nextCursor: z.string().nullable(),
});
export const rankQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(500).optional(),
});
export const rankCursor = z.strictObject({
  openingId: z.uuid(),
  version: z.string().regex(/^[a-f0-9]{64}$/),
  score: z.number().int().min(0).max(10000),
  id: z.uuid(),
});
