export type Visibility = "public" | "recruiters_only" | "hidden";
export type ProfileFields = {
  handle: string;
  headline: string;
  bio: string;
  department: string | null;
  graduationYear: number | null;
  visibility: Visibility;
  skills: string[];
};
export type Profile = ProfileFields & { completeness: number };
export type ProjectFields = {
  title: string;
  description: string;
  techStack: string[];
  repoUrl: string | null;
  demoUrl: string | null;
  status: "draft" | "published";
  skills: string[];
};
export type Project = ProjectFields & {
  id: string;
  images: string[];
  source: "manual" | "github";
  suggestedSkills: string[];
};
export type PublicProfile = Omit<ProfileFields, "visibility"> & {
  projects: Omit<Project, "status" | "source" | "suggestedSkills">[];
};
