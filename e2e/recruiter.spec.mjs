import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  browserApi,
  mailFor,
  recruiterAccount,
  withFixtureDatabase,
} from "./fixtures.mjs";

test("J3 recruiter approval takes effect on the current session and free mail is refused", async ({
  page,
  browser,
}) => {
  await recruiterAccount(page, browser, async () => {
    await expect(
      page
        .getByRole("region", { name: "Recruiter status" })
        .getByText("pending", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Discover students" }),
    ).toHaveCount(0);
    expect(
      (await browserApi(page, "/api/management/discovery/students")).status(),
    ).toBe(403);
  });
  expect(
    (await browserApi(page, "/api/management/discovery/students")).status(),
  ).toBe(200);
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Discover students" }),
  ).toBeVisible();
  const email = "scoutly-e2e-" + randomUUID() + "@gmail.com";
  const denied = await browserApi(page, "/api/auth/request", "POST", {
    email,
    intent: "recruiter",
    ageConfirmed: true,
  });
  expect(denied.status()).toBe(202);
  expect(await mailFor(email)).toEqual([]);
});

test("J4 filtered discovery paginates and omits hidden and blocked students", async ({
  page,
  browser,
}) => {
  const recruiter = await recruiterAccount(page, browser);
  const prefix = "discovery-" + randomUUID().slice(0, 10);
  const skill = "Skill " + prefix;
  await withFixtureDatabase(async (db) => {
    await db.query("BEGIN");
    const {
      rows: [college],
    } = await db.query(
      "SELECT id FROM public.colleges WHERE slug='nit-silchar'",
    );
    const {
      rows: [tag],
    } = await db.query(
      "INSERT INTO public.skills (name, slug) VALUES ($1,$2) RETURNING id",
      [skill, skill.toLowerCase().replaceAll(" ", "-")],
    );
    for (const suffix of [
      ...Array.from({ length: 13 }, (_, i) => String(i)),
      "hidden",
      "blocked",
      "wrong-year",
      "wrong-department",
      "wrong-skill",
    ]) {
      const handle = prefix + "-" + suffix;
      const {
        rows: [user],
      } = await db.query(
        "INSERT INTO public.users (email,role,college_id,email_verified_at) VALUES ($1,'student',$2,now()) RETURNING id",
        [handle + "@seed.invalid", college.id],
      );
      const {
        rows: [profile],
      } = await db.query(
        "INSERT INTO public.student_profiles (user_id,college_id,handle,headline,department,graduation_year,visibility) VALUES ($1,$2,$3,$3,$4,$5,$6) RETURNING id",
        [
          user.id,
          college.id,
          handle,
          suffix === "wrong-department"
            ? "Mechanical Engineering"
            : "Computer Science and Engineering",
          suffix === "wrong-year" ? 2029 : 2028,
          suffix === "hidden" ? "hidden" : "recruiters_only",
        ],
      );
      if (suffix !== "wrong-skill")
        await db.query(
          "INSERT INTO public.profile_skills (profile_id,skill_id,college_id) VALUES ($1,$2,$3)",
          [profile.id, tag.id, college.id],
        );
      if (suffix === "blocked")
        await db.query(
          "INSERT INTO public.recruiter_blocks (student_user_id,college_id,recruiter_user_id) SELECT $1,$2,id FROM public.users WHERE email=$3",
          [user.id, college.id, recruiter],
        );
    }
    await db.query("COMMIT");
  });
  await page.goto("/account/recruiter/discovery");
  await page.getByLabel("Skills (comma-separated)").fill(skill);
  await page.getByLabel("Graduation year").fill("2028");
  await page
    .getByLabel("Department", { exact: true })
    .fill("Computer Science and Engineering");
  const results = page.getByRole("link", {
    name: new RegExp("^" + prefix + "-"),
  });
  const done = page.waitForResponse(
    (response) =>
      response.url().includes("skills=") &&
      response.url().includes("graduationYear="),
  );
  await page.getByRole("button", { name: "Search", exact: true }).click();
  expect((await done).status()).toBe(200);
  await expect(results).toHaveCount(12);
  await page.getByRole("button", { name: "Load more students" }).click();
  await expect(results).toHaveCount(13);
  for (const suffix of [
    "hidden",
    "blocked",
    "wrong-year",
    "wrong-department",
    "wrong-skill",
  ])
    await expect(
      page.getByRole("link", { name: prefix + "-" + suffix }),
    ).toHaveCount(0);
  await page.getByRole("link", { name: prefix + "-0", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: prefix + "-0" }),
  ).toBeVisible();
  for (const suffix of ["hidden", "blocked"]) {
    const response = await browserApi(
      page,
      process.env.SCOUTLY_E2E_API +
        "/recruiter/students/" +
        prefix +
        "-" +
        suffix,
    );
    expect(response.status()).toBe(404);
    expect(await response.text()).not.toContain(prefix);
  }
});

test("J5 validates the requirement brief, publishes, pauses and closes", async ({
  page,
  browser,
}) => {
  await recruiterAccount(page, browser);
  const title = "Proof brief " + randomUUID();
  await page.goto("/account/recruiter/openings");
  await page.getByRole("button", { name: "New opening" }).click();
  await page.getByLabel("Opening title").fill(title);
  await page
    .getByLabel("First 30 days")
    .fill("Deliver the first working demo.");
  for (let step = 0; step < 2; step++)
    await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Save draft" }).click();
  const row = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: title }) });
  await row.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    /pay range|unpaid/i,
  );
  await expect(
    row.getByRole("link", { name: "View ranked matches" }),
  ).toHaveCount(0);
  const listing = await browserApi(page, "/api/management/recruiter/openings");
  expect(listing.ok()).toBe(true);
  const items = await listing.json();
  const { id } = items.find((item) => item.title === title);
  const url = "/api/management/recruiter/openings/" + id;
  const fields = {
    title,
    type: "internship",
    first30Days: "Deliver the first working demo.",
    payIsZero: true,
  };
  expect((await browserApi(page, url, "PUT", fields)).status()).toBe(200);
  const missingDeadline = await browserApi(page, url + "/publish", "POST");
  expect(missingDeadline.status()).toBe(400);
  expect(await missingDeadline.text()).toContain("response deadline");
  fields.responseDeadlineDays = 5;
  expect((await browserApi(page, url, "PUT", fields)).status()).toBe(200);
  const missingProof = await browserApi(page, url + "/publish", "POST");
  expect(missingProof.status()).toBe(400);
  expect(await missingProof.text()).toContain(
    "must-have skill with expected proof",
  );
  fields.requirements = [
    { skill: "TypeScript", kind: "must", proofExpected: "Link to typed code" },
  ];
  expect((await browserApi(page, url, "PUT", fields)).status()).toBe(200);
  await page.reload();
  await row.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(
    row.getByRole("link", { name: "View ranked matches" }),
  ).toBeVisible();
  await row.getByRole("button", { name: "Pause" }).click();
  await expect(row.getByText("paused", { exact: true })).toBeVisible();
  await expect(
    row.getByRole("link", { name: "View ranked matches" }),
  ).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await row.getByRole("button", { name: "Close opening" }).click();
  await expect(row.getByText("closed", { exact: true })).toBeVisible();
  await expect(
    row.getByRole("button", { name: "Publish", exact: true }),
  ).toHaveCount(0);
});
