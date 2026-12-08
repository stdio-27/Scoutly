import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { signIn, studentEmail } from "./fixtures.mjs";

const sharp = createRequire(
  new URL("../apps/api/package.json", import.meta.url),
)("sharp");

async function savePublicProfile(page, handle) {
  await page.goto("/account/profile");
  await page.getByLabel("Handle", { exact: true }).fill(handle);
  await page.getByLabel("Headline").fill("Student proof fixture");
  await page.getByLabel("Graduation year").fill("2028");
  await page.getByLabel("Visibility").selectOption("public");
  await page.getByLabel("Profile skills search").fill("TypeScript");
  await page.getByLabel("Profile skills search").press("Enter");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
  await expect(
    page.getByRole("complementary", { name: "Live preview" }),
  ).toContainText("Student proof fixture");
}

test("J1 publishes explicit proof with EXIF stripped and hides the profile", async ({
  page,
  request,
}) => {
  const email = studentEmail();
  const handle = "proof-" + randomUUID();
  await signIn(page, email, "student");
  await expect(
    page.getByText(/Suggested from your college email/),
  ).toBeVisible();
  await expect(page.getByLabel("Department")).toHaveValue(
    "Computer Science and Engineering",
  );
  await page.getByRole("button", { name: "Save department" }).click();
  await expect(page.getByText("Department saved.")).toBeVisible();
  await savePublicProfile(page, handle);
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Project title").fill("Proof with an image");
  await page.getByLabel("Project skills search").fill("PostgreSQL");
  await page.getByLabel("Project skills search").press("Enter");
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByText("Project saved.")).toBeVisible();
  await page.goto("/s/" + handle);
  await expect(page).toHaveTitle("Student proof fixture");
  await expect(
    page.getByRole("heading", { name: "Student proof fixture" }),
  ).toBeVisible();
  await expect(page.getByText("Proof with an image")).toHaveCount(0);
  await expect(page.getByText(email)).toHaveCount(0);

  await page.goto("/account/profile");
  await page.getByRole("button", { name: "Edit Proof with an image" }).click();
  const original = await sharp({
    create: { width: 30, height: 20, channels: 3, background: "#2266AA" },
  })
    .withExif({ IFD0: { Artist: "Private E2E metadata" } })
    .jpeg()
    .toBuffer();
  expect((await sharp(original).metadata()).exif).toBeDefined();
  await page.getByLabel(/^Project image/).setInputFiles({
    name: "private-metadata.jpg",
    mimeType: "image/jpeg",
    buffer: original,
  });
  await expect(page.getByText("Project image added.")).toBeVisible();
  await page.getByLabel("Publish project").check();
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByText("Project saved.")).toBeVisible();
  await page.goto("/s/" + handle);
  await expect(
    page.getByRole("heading", { name: "Proof with an image" }),
  ).toBeVisible();
  await expect(page.getByText("PostgreSQL", { exact: true })).toBeVisible();
  const asset = await page
    .getByRole("img", { name: "Proof with an image project image" })
    .getAttribute("src");
  const image = await request.get(asset);
  expect(image.ok()).toBe(true);
  const metadata = await sharp(await image.body()).metadata();
  expect(metadata.exif).toBeUndefined();
  expect([metadata.width, metadata.height]).toEqual([30, 20]);

  await page.goto("/account/profile");
  await page.getByLabel("Visibility").selectOption("hidden");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
  expect((await page.goto("/s/" + handle)).status()).toBe(404);
  await expect(page.getByText("Proof with an image")).toHaveCount(0);
});

test("J2 imports owned repositories and preserves edits on repeat import", async ({
  page,
}) => {
  await signIn(page, studentEmail(), "student");
  const handle = "github-" + randomUUID();
  await savePublicProfile(page, handle);
  await page.getByRole("link", { name: "Import from GitHub" }).click();
  await page.getByRole("button", { name: "Connect GitHub" }).click();
  await expect(
    page.getByText("scoutly-fixture", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Import public repositories" })
    .click();
  await expect(page.getByText("1 new drafts imported.")).toBeVisible();
  await expect(page.getByLabel("fork (fork)")).not.toBeChecked();
  await expect(page.getByLabel("archived (archived)")).not.toBeChecked();
  await page.getByRole("link", { name: "Review imported drafts" }).click();
  await expect(page.getByRole("button", { name: "Edit fork" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit archived" })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Edit work" }).click();
  await page.getByRole("button", { name: "Add TypeScript" }).click();
  await page.getByLabel("Project title").fill("Manually edited proof");
  await page.getByLabel("Publish project").check();
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByText("Project saved.")).toBeVisible();
  await page.getByRole("link", { name: "Import from GitHub" }).click();
  await page
    .getByRole("button", { name: "Import public repositories" })
    .click();
  await expect(page.getByText("0 new drafts imported.")).toBeVisible();
  await page.goto("/s/" + handle);
  await expect(
    page.getByRole("heading", { name: "Manually edited proof" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "work", exact: true }),
  ).toHaveCount(0);
});
