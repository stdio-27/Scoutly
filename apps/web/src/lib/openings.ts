export const kinds = ["internship", "full_time", "project", "gig"] as const;
export const periods = [
  "hour",
  "day",
  "week",
  "month",
  "year",
  "fixed",
] as const;
export const openingLabels = {
  internship: "Internship",
  full_time: "Full time",
  project: "Project",
  gig: "Gig",
};

export type Opening = OpeningBrief;
export type OpeningFields = Omit<OpeningBrief, "id" | "status">;

export function payText(
  row: Pick<
    OpeningFields,
    "payIsZero" | "payMin" | "payMax" | "payCurrency" | "payPeriod"
  >,
) {
  if (row.payIsZero) return "Unpaid";
  if (
    row.payMin === null ||
    row.payMax === null ||
    !row.payCurrency ||
    !row.payPeriod
  )
    return "Pay not set";
  return (
    row.payCurrency +
    " " +
    row.payMin +
    "–" +
    row.payMax +
    (row.payPeriod === "fixed" ? " fixed" : " per " + row.payPeriod)
  );
}
import type { OpeningBrief } from "@scoutly/shared";
