import { createHash } from "node:crypto";
import { z } from "zod";
import { normalizeSkill } from "../profiles/profile-input";

const skill = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .refine((item) => !/\p{Cs}/u.test(item));
const query = z.strictObject({
  q: z.string().trim().max(120).default(""),
  skills: z.preprocess(
    (value) => (typeof value === "string" ? [value] : value),
    z.array(skill).max(12).optional(),
  ),
  skillMode: z.enum(["all", "any"]).default("all"),
  graduationYear: z
    .string()
    .regex(/^\d{4}$/)
    .transform(Number)
    .pipe(z.number().int().min(1900).max(2200))
    .optional(),
  department: z.string().trim().min(1).max(100).optional(),
  college: z.uuid().optional(),
  hasProjects: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  limit: z
    .string()
    .regex(/^\d{1,2}$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(30))
    .optional(),
  cursor: z
    .string()
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});
const cursorShape = z.object({
  score: z.number().int().nonnegative(),
  id: z.uuid(),
  filter: z.string(),
});

export function parseDiscoveryQuery(raw: unknown) {
  const input = query.parse(raw);
  const { cursor, limit, skills, ...filters } = input;
  const search = {
    ...filters,
    skills: [
      ...new Set(skills?.map((value) => normalizeSkill(value).slug)),
    ].sort(),
  };
  const filter = createHash("sha256")
    .update(JSON.stringify(search))
    .digest("base64url");
  const after = cursor
    ? cursorShape.parse(
        JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
      )
    : null;
  if (after && after.filter !== filter) throw new Error("Mismatched cursor");
  return { ...search, limit: limit ?? 12, filter, after };
}
export type DiscoveryQuery = ReturnType<typeof parseDiscoveryQuery>;

export function encodeCursor(score: number, id: string, filter: string) {
  return Buffer.from(JSON.stringify({ score, id, filter })).toString(
    "base64url",
  );
}
