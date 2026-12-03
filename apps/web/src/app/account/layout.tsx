import Link from "next/link";
import type { ReactNode } from "react";
import { requireSession } from "../../lib/auth-server";
import { LogoutButton } from "./logout-button";
import { NotificationBell } from "./notifications/notification-bell";

export default async function AccountLayout({
  children,
}: {
  children: ReactNode;
}) {
  const session = await requireSession();
  const hasContacts =
    session.role === "student" || session.role === "recruiter";
  return (
    <>
      <header className="border-b border-slate-800">
        <nav
          aria-label="Account navigation"
          className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-6 py-4"
        >
          <Link href="/account" className="font-semibold">
            Scoutly
          </Link>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {hasContacts && (
              <>
                <Link
                  href="/account/contacts"
                  className="text-sky-300 underline"
                >
                  Contacts
                </Link>
                <NotificationBell />
              </>
            )}
            <Link href="/privacy-settings" className="text-sky-300 underline">
              Your data
            </Link>
            <LogoutButton />
          </div>
        </nav>
      </header>
      {children}
    </>
  );
}
