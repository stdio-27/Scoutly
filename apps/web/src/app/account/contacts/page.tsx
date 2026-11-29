import type {
  ContactActivity,
  ContactPreferences,
  ContactRequests,
} from "@scoutly/shared";
import Link from "next/link";
import { redirect } from "next/navigation";
import { accountApi } from "../../../lib/account-api";
import { requireSession } from "../../../lib/auth-server";
import { ContactsPanel } from "./contacts-panel";

export default async function ContactsPage() {
  const { role } = await requireSession();
  if (role !== "student" && role !== "recruiter") redirect("/account");
  const [requests, preferences, activity] = await Promise.all([
    accountApi<ContactRequests>("/me/contacts"),
    accountApi<ContactPreferences>("/me/contacts/preferences"),
    role === "student"
      ? accountApi<ContactActivity>("/me/contacts/activity")
      : [],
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
        requests={requests}
        preferences={preferences}
        role={role}
      />
      {role === "student" && (
        <section className="grid gap-3">
          <h2 className="text-xl font-semibold">Recent recruiter activity</h2>
          {!activity.length ? (
            <p>No organization activity to show.</p>
          ) : (
            <ul className="grid gap-2">
              {activity.map((item) => (
                <li key={item.organizationId}>
                  {item.organization} · {item.views} views · {item.contacts}{" "}
                  contact requests
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
