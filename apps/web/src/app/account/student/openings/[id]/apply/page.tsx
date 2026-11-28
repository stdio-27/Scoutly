import type { ApplicationOptions } from "@scoutly/shared";
import Link from "next/link";
import { notFound } from "next/navigation";
import { studentOpeningsResponse } from "../../student-openings-response";
import { ApplyForm } from "./apply-form";

export default async function ApplyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const response = await studentOpeningsResponse(
    "/openings/" + encodeURIComponent(id) + "/application-options",
  );
  if (response.status === 400 || response.status === 404) notFound();
  if (!response.ok) throw new Error("Could not load the application form.");
  const options: ApplicationOptions = await response.json();
  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-6 py-10">
      <Link
        href={"/account/student/openings/" + options.openingId}
        className="text-sky-300 underline"
      >
        Back to opening
      </Link>
      <h1 className="break-words text-3xl font-semibold">
        Apply to {options.title}
      </h1>
      {!options.completeProfile ? (
        <p>
          Complete your profile with your department and graduation year.{" "}
          <Link className="text-sky-300 underline" href="/account/profile">
            Edit your profile
          </Link>
        </p>
      ) : options.existingId ? (
        <p>
          You have already applied to this opening.{" "}
          <Link
            className="text-sky-300 underline"
            href="/account/student/applications"
          >
            View my applications
          </Link>
        </p>
      ) : options.openCount >= options.openLimit ? (
        <p>
          You have reached your limit of {options.openLimit} open applications.{" "}
          <Link
            className="text-sky-300 underline"
            href="/account/student/applications"
          >
            View my applications
          </Link>
        </p>
      ) : (
        <ApplyForm options={options} />
      )}
    </main>
  );
}
