import { expect, test } from "vitest";
import {
  collegeInput,
  reviewInput,
} from "../dist/modules/admin/admin.controller.js";

test("requires a decision reason and limits approval outcomes", () => {
  expect(
    reviewInput.safeParse({ decision: "approved", reason: " " }).success,
  ).toBe(false);
  expect(
    reviewInput.safeParse({ decision: "pending", reason: "Incomplete" })
      .success,
  ).toBe(false);
  expect(
    reviewInput.parse({ decision: "rejected", reason: " Add details. " })
      .reason,
  ).toBe("Add details.");
});

test("normalizes college slugs and validates complete domains", () => {
  const college = {
    name: "Engineering College",
    slug: " Engineering ",
    emailDomains: [" Engineering.Example "],
  };
  expect(collegeInput.parse(college)).toMatchObject({
    slug: "engineering",
    emailDomains: ["engineering.example"],
  });
  expect(
    collegeInput.safeParse({
      ...college,
      emailDomains: ["https://engineering.example"],
    }).success,
  ).toBe(false);
  expect(
    collegeInput.safeParse({
      ...college,
      emailDomains: ["-engineering.example"],
    }).success,
  ).toBe(false);
});
