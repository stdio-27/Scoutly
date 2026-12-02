import { NextPage } from "../../../components/next-page";
import { cursorPath, type CursorParams } from "../../../lib/cursor";
import type {
  ContactActivity,
  ContactPreferences,
  ContactRequests,
} from "@scoutly/shared";
import Link from "next/link";
import { redirect } from "next/navigation";
import { accountApi, accountPage } from "../../../lib/account-api";
import { requireSession } from "../../../lib/auth-server";
import { ContactsPanel } from "./contacts-panel";

export default async function ContactsPage({
  searchParams,
}: {
  searchParams: CursorParams;
}) {
  const { role } = await requireSession();
  if (role !== "student" && role !== "recruiter") redirect("/account");
  const { cursor, activityCursor } = await searchParams;
  const [requests, preferences, activity] = await Promise.all([
    accountPage<ContactRequests>(cursorPath("/me/contacts", cursor)),
    accountApi<ContactPreferences>("/me/contacts/preferences"),
    role === "student"
      ? accountPage<ContactActivity>(
          cursorPath("/me/contacts/activity", activityCursor),
        )
      : { data: [], nextCursor: null },
  ]);
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-6 py-10">
      <h1 className="text-3xl font-semibold">Contacts</h1>
      {role === "recruiter" && (
        <Link
          className="text-sky-300 underline"
          href="/account/recruiter/saved-students"
        >
          Saved students
        </Link>
      )}
      <ContactsPanel
        requests={requests.data}
        preferences={preferences}
        role={role}
      />
      <NextPage cursor={requests.nextCursor} label="More contact requests" />
      {role === "student" && (
        <section className="grid gap-3">
          <h2 className="text-xl font-semibold">Recent recruiter activity</h2>
          {!activity.data.length ? (
            <p>No organization activity to show.</p>
          ) : (
            <ul className="grid gap-2">
              {activity.data.map((item) => (
                <li key={item.organizationId}>
                  {item.organization} · {item.views} views · {item.contacts}{" "}
                  contact requests
                </li>
              ))}
            </ul>
          )}
          <NextPage
            cursor={activity.nextCursor}
            parameter="activityCursor"
            label="More activity"
          />
        </section>
      )}
    </main>
  );
}
