import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { requestContextSchema } from "../dist/database/request-context.js";

test("college-scoped roles require a college ID and global roles require null", () => {
  const userId = randomUUID();
  const collegeId = randomUUID();

  expect(
    requestContextSchema.parse({ userId, collegeId, role: "student" }),
  ).toEqual({ userId, collegeId, role: "student" });
  expect(
    requestContextSchema.safeParse({
      userId,
      collegeId: null,
      role: "college_admin",
    }).success,
  ).toBe(false);
  expect(
    requestContextSchema.safeParse({ userId, collegeId, role: "recruiter" })
      .success,
  ).toBe(false);
  expect(
    requestContextSchema.safeParse({
      userId,
      collegeId: null,
      role: "platform_admin",
    }).success,
  ).toBe(true);
  expect(
    requestContextSchema.safeParse({
      userId: "invalid",
      collegeId,
      role: "student",
    }).success,
  ).toBe(false);
});
