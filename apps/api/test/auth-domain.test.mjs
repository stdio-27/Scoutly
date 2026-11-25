import { expect, test } from "vitest";
import {
  isCompanyDomain,
  matchesEmailDomain,
  suggestDepartment,
} from "../dist/modules/auth/domain.js";

test.each(["nits.ac.in", "cse.nits.ac.in", "ee.nits.ac.in", "club.nits.ac.in"])(
  "accepts the college domain or a proper subdomain (%s)",
  (domain) => expect(matchesEmailDomain(domain, "nits.ac.in")).toBe(true),
);

test.each(["evilnits.ac.in", "nits.ac.in.evil.com", "nits.sc.in"])(
  "rejects non-college domains (%s)",
  (domain) => expect(matchesEmailDomain(domain, "nits.ac.in")).toBe(false),
);

test("department labels are only suggestions for known NIT Silchar subdomains", () => {
  expect(suggestDepartment("cse.nits.ac.in")).toBe(
    "Computer Science and Engineering",
  );
  expect(suggestDepartment("ee.nits.ac.in")).toBe("Electrical Engineering");
  expect(suggestDepartment("club.nits.ac.in")).toBeNull();
  expect(suggestDepartment("nits.ac.in")).toBeNull();
  expect(suggestDepartment("cse.nits.ac.in.evil.com")).toBeNull();
  expect(isCompanyDomain("gmail.com")).toBe(false);
  expect(isCompanyDomain("company.example")).toBe(true);
});
