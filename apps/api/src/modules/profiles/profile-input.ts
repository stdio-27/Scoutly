import { z } from "zod";
import { cleanPlainText } from "../../security/plain-text";

export const handle = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,59}$/);
const skill = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .refine((value) => /[\p{L}\p{N}]/u.test(value) && !/\p{Cs}/u.test(value));
const skills = z.array(skill).max(20);
const url = z
  .string()
  .trim()
  .max(2048)
  .pipe(z.url({ protocol: /^https?$/ }))
  .nullable();
export const visibility = z.enum(["public", "recruiters_only", "hidden"]);
export const projectStatus = z.enum(["draft", "published"]);

export const profileInput = z.strictObject({
  handle,
  headline: z.string().trim().max(140).overwrite(cleanPlainText),
  bio: z.string().trim().max(2000).overwrite(cleanPlainText),
  department: z.string().trim().min(1).max(100).nullable(),
  graduationYear: z.number().int().min(1900).max(2200).nullable(),
  visibility,
  skills,
});
export const projectInput = z.strictObject({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(3000).overwrite(cleanPlainText),
  techStack: z.array(z.string().trim().min(1).max(40)).max(20),
  repoUrl: url,
  demoUrl: url,
  status: projectStatus,
  skills: z.array(skill).max(100),
});

export function normalizeSkill(name: string) {
  const display = name.normalize("NFKC").trim().replace(/\s+/gu, " ");
  return {
    name: display,
    slug: encodeURIComponent(display.toLowerCase().replaceAll(" ", "-")),
  };
}

export function completeness(
  profile: {
    handle: string;
    headline: string;
    bio: string;
    department: string | null;
    graduationYear: number | null;
    skills: string[];
  },
  hasPublishedProject: boolean,
) {
  const checks = [
    !/^student-[0-9a-f-]{36}$/.test(profile.handle),
    Boolean(profile.headline),
    Boolean(profile.bio),
    Boolean(profile.department),
    profile.graduationYear !== null,
    profile.skills.length > 0,
    hasPublishedProject,
  ];
  return Math.round((100 * checks.filter(Boolean).length) / checks.length);
}
