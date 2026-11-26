import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { apiBase, requireSession } from "../../../lib/auth-server";
import type { Profile, Project } from "../../../lib/profile-types";
import { ProfileEditor } from "./profile-editor";

export default async function ProfileEditorPage() {
  const session = await requireSession();
  if (session.role !== "student") redirect("/account");
  const cookie = (await cookies()).toString();
  const options = {
    headers: { cookie },
    cache: "no-store" as const,
    signal: AbortSignal.timeout(6000),
  };
  const [profile, projects] = await Promise.all([
    fetch(new URL("/me/profile", apiBase()), options),
    fetch(new URL("/me/projects", apiBase()), options),
  ]);
  if (!profile.ok || !projects.ok)
    throw new Error("Could not load the profile editor");
  return (
    <ProfileEditor
      initialProfile={(await profile.json()) as Profile}
      initialProjects={(await projects.json()) as Project[]}
    />
  );
}
