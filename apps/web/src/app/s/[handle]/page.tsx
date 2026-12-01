import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { PublicProfile } from "../../../components/public-profile";
import { ReportAction } from "../../../components/report-action";
import { apiBase } from "../../../lib/auth-server";
import type { PublicProfile as Profile } from "../../../lib/profile-types";

const getProfile = cache(async (handle: string): Promise<Profile> => {
  const response = await fetch(
    new URL("/profiles/" + encodeURIComponent(handle), apiBase()),
    {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error("Could not load profile");
  return (await response.json()) as Profile;
});

type Props = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const profile = await getProfile((await params).handle);
  const title = profile.headline || "@" + profile.handle;
  const description =
    profile.bio.slice(0, 160) ||
    "View " + profile.handle + "'s projects and skills on Scoutly.";
  return {
    title,
    description,
    openGraph: { title, description, type: "profile" },
  };
}

export default async function StudentPage({ params }: Props) {
  const profile = await getProfile((await params).handle);
  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <PublicProfile profile={profile} />
      <ReportAction targetType="profile" reference={profile.handle} />
    </main>
  );
}
