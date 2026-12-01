import { z } from "zod";
import { cleanPlainText } from "../../security/plain-text";
import { normalizeSkill } from "../profiles/profile-input";

export const openingTypes = [
  "internship",
  "full_time",
  "project",
  "gig",
] as const;
export const payPeriods = [
  "hour",
  "day",
  "week",
  "month",
  "year",
  "fixed",
] as const;
export const statuses = [
  "draft",
  "published",
  "paused",
  "closed",
  "filled",
] as const;
const note = (size: number) =>
  z.string().trim().max(size).overwrite(cleanPlainText);
const amount = z.number().min(0).max(9999999999.99).multipleOf(0.01).nullable();
export const openingInput = z
  .strictObject({
    title: note(150).min(1),
    type: z.enum(openingTypes),
    first30Days: note(5000).default(""),
    description: note(10000).default(""),
    location: note(160).nullable().default(null),
    remote: z.boolean().default(false),
    duration: note(100).nullable().default(null),
    payMin: amount.default(null),
    payMax: amount.default(null),
    payCurrency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/)
      .nullable()
      .default(null),
    payPeriod: z.enum(payPeriods).nullable().default(null),
    payIsZero: z.boolean().default(false),
    eligibleGraduationYears: z
      .array(z.number().int().min(1900).max(2200))
      .max(40)
      .default([]),
    eligibleDepartments: z.array(note(100).min(1)).max(40).default([]),
    responseDeadlineDays: z
      .number()
      .int()
      .positive()
      .max(2147483647)
      .nullable()
      .default(null),
    closesAt: z.iso.datetime({ offset: true }).nullable().default(null),
    blindFirst: z.boolean().default(false),
    requirements: z
      .array(
        z.strictObject({
          skill: note(40)
            .min(1)
            .refine(
              (value) => /[\p{L}\p{N}]/u.test(value) && !/\p{Cs}/u.test(value),
            ),
          kind: z.enum(["must", "nice"]),
          proofExpected: note(1000).default(""),
        }),
      )
      .max(40)
      .default([]),
  })
  .superRefine((input, ctx) => {
    const slugs = input.requirements.map(
      ({ skill }) => normalizeSkill(skill).slug,
    );
    if (new Set(slugs).size !== slugs.length)
      ctx.addIssue({
        code: "custom",
        message: "Use each skill only once",
        path: ["requirements"],
      });
  });

export type OpeningInput = z.infer<typeof openingInput>;

export function publishProblems(
  opening: {
    payIsZero: boolean;
    payMin: number | null;
    payMax: number | null;
    payCurrency: string | null;
    payPeriod: string | null;
    responseDeadlineDays: number | null;
    closesAt: Date | null;
    requirements: { kind: string; proofExpected: string }[];
  },
  deadlineLimit: number,
  now: Date,
) {
  const problems: string[] = [];
  if (
    opening.payIsZero
      ? opening.payMin !== null ||
        opening.payMax !== null ||
        opening.payCurrency !== null ||
        opening.payPeriod !== null
      : opening.payMin === null ||
        opening.payMax === null ||
        opening.payMin < 0 ||
        opening.payMax <= 0 ||
        opening.payMax < opening.payMin ||
        !opening.payCurrency ||
        !opening.payPeriod
  )
    problems.push(
      "Specify a pay range with currency and period, or mark the opening unpaid.",
    );
  if (
    opening.responseDeadlineDays === null ||
    opening.responseDeadlineDays < 1 ||
    opening.responseDeadlineDays > deadlineLimit
  )
    problems.push(
      "Set the response deadline to between 1 and " + deadlineLimit + " days.",
    );
  if (
    !opening.requirements.some(
      (item) => item.kind === "must" && item.proofExpected.trim(),
    )
  )
    problems.push("Add at least one must-have skill with expected proof.");
  if (opening.closesAt && opening.closesAt <= now)
    problems.push("The application closing time must be in the future.");
  return problems;
}
