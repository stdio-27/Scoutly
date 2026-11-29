import type { StudentApplications } from "@scoutly/shared";

type Application = StudentApplications[number];
export const applicationState: Record<Application["state"], string> = {
  submitted: "Submitted",
  shortlisted: "Shortlisted",
  invited: "Invited",
  connected: "Connected",
  declined: "Declined",
  expired: "Expired",
  withdrawn: "Withdrawn",
};
export const declineReasons: Record<
  NonNullable<Application["declineReason"]>,
  string
> = {
  skills_gap: "Skills gap",
  role_filled: "Role filled",
  not_a_fit: "Not a fit for this role",
  other: "Other",
};
export const applicationNotices: Record<
  NonNullable<Application["notice"]>["reason"],
  string
> = {
  deadline:
    "This application expired because the recruiter did not respond by the deadline.",
  opening_closed:
    "This application ended because the recruiter closed the opening.",
  opening_filled: "This application ended because the opening was filled.",
  invite_expired:
    "This application ended because the contact invitation expired.",
};
export function deadline(value: string) {
  return (
    new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    }).format(new Date(value)) + " IST"
  );
}
