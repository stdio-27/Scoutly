import Link from "next/link";
import type { ReactNode } from "react";
import { requireSession } from "../../lib/auth-server";
import { LogoutButton } from "./logout-button";

export default async function AccountLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireSession();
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
          <LogoutButton />
        </nav>
      </header>
      {children}
    </>
  );
}
