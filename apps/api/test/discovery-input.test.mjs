import { expect, test } from "vitest";
import {
  encodeCursor,
  parseDiscoveryQuery,
} from "../dist/modules/discovery/discovery-input.js";

test("normalizes and deduplicates skills and keeps distinct skill names", () => {
  const result = parseDiscoveryQuery({
    skills: [" TypeScript ", "typescript", "C++", "C#"],
    hasProjects: "false",
  });
  expect(result.skills).toEqual(["c%23", "c%2B%2B", "typescript"]);
  expect(result.hasProjects).toBe(false);
  expect(parseDiscoveryQuery({ skills: "SQL" }).skills).toEqual(["sql"]);
});

test("bounds pagination and ties a cursor to its search filters", () => {
  const first = parseDiscoveryQuery({
    q: "automation",
    skills: ["SQL", "TypeScript"],
    limit: "2",
  });
  const id = "0f71d7e7-f34d-44d5-b677-ff33c37b8134";
  const cursor = encodeCursor(145, id, first.filter);
  expect(
    parseDiscoveryQuery({
      q: "automation",
      skills: ["typescript", "sql"],
      cursor,
    }).after,
  ).toMatchObject({ score: 145, id });
  expect(() => parseDiscoveryQuery({ q: "different", cursor })).toThrow();
  expect(() => parseDiscoveryQuery({ limit: "31" })).toThrow();
  expect(() => parseDiscoveryQuery({ cursor: "bad" })).toThrow();
});
