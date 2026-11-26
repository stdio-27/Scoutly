import { expect, test } from "vitest";
import {
  completeness,
  normalizeSkill,
  profileInput,
  projectInput,
} from "../dist/modules/profiles/profile-input.js";

test("normalizes skill spelling and preserves meaningful punctuation", () => {
  expect(normalizeSkill(" ＴypeScript ").slug).toBe("typescript");
  expect(normalizeSkill("  machine   learning ").slug).toBe("machine-learning");
  expect(normalizeSkill("C++").slug).not.toBe(normalizeSkill("C#").slug);
});

test("validates editable fields and accepts only HTTP project URLs", () => {
  const profile = {
    handle: " My-work ",
    headline: "",
    bio: "",
    department: null,
    graduationYear: null,
    visibility: "hidden",
    skills: [],
  };
  expect(profileInput.parse(profile).handle).toBe("my-work");
  expect(
    profileInput.safeParse({ ...profile, collegeId: "forged" }).success,
  ).toBe(false);
  const project = {
    title: "Proof",
    description: "",
    techStack: [],
    repoUrl: null,
    demoUrl: "https://example.test",
    status: "draft",
    skills: [],
  };
  expect(projectInput.safeParse(project).success).toBe(true);
  expect(
    projectInput.safeParse({ ...project, demoUrl: "javascript:alert(1)" })
      .success,
  ).toBe(false);
});

test("completeness counts explicit skills and published work", () => {
  const profile = {
    handle: "my-work",
    headline: "Builder",
    bio: "Some work",
    department: "Engineering",
    graduationYear: 2028,
    skills: ["TypeScript"],
  };
  expect(completeness(profile, false)).toBe(86);
  expect(completeness(profile, true)).toBe(100);
  expect(
    completeness(
      { ...profile, handle: "student-01a234ab-0123-0123-abcd-abcd12340123" },
      true,
    ),
  ).toBe(86);
});
