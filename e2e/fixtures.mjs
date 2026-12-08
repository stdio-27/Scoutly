import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { expect } from "@playwright/test";

const pg = createRequire(new URL("../apps/api/package.json", import.meta.url))(
  "pg",
);

export async function withFixtureDatabase(work) {
  const url = new URL(process.env.DATABASE_ADMIN_URL);
  if (
    url.hostname !== "127.0.0.1" ||
    !/^\/scoutly_e2e_[a-f0-9]{32}$/.test(url.pathname)
  )
    throw new Error(
      "Fixtures require the disposable local browser-test database.",
    );
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

export function browserApi(page, path, method = "GET", data) {
  return page.request.fetch(path, {
    method,
    data,
    headers: { Origin: process.env.SCOUTLY_E2E_WEB },
  });
}

export async function fixtureAdmin(browser) {
  const email = "admin-" + randomUUID() + "@example.test";
  await withFixtureDatabase((db) =>
    db.query(
      "INSERT INTO public.users (email, role) VALUES ($1, 'platform_admin')",
      [email],
    ),
  );
  const page = await browser.newPage();
  await signIn(page, email, "login");
  return page;
}

export async function recruiterAccount(
  page,
  browser,
  beforeApproval = async () => {},
) {
  const domain = "company-" + randomUUID() + ".example.test";
  const email = "hiring@" + domain;
  await signIn(page, email, "recruiter");
  const company = "Company " + domain.split(".")[0];
  await page.getByLabel("Company name").fill(company);
  await page.getByLabel("Website").fill("https://" + domain);
  await page
    .getByLabel("What you hire for")
    .fill("Students who build software");
  await page.getByRole("button", { name: "Submit company profile" }).click();
  await expect(
    page.getByText("Your company profile is awaiting review."),
  ).toBeVisible();
  await beforeApproval();

  const admin = await fixtureAdmin(browser);
  try {
    const queue = await browserApi(admin, "/api/management/admin/recruiters");
    expect(queue.ok()).toBe(true);
    const review = (await queue.json()).find(
      (record) => record.user.email === email,
    );
    expect(review).toBeDefined();
    const decision = await browserApi(
      admin,
      "/api/management/admin/recruiters/" + review.id + "/review",
      "POST",
      {
        decision: "approved",
        reason: "Verified synthetic company for the browser test.",
      },
    );
    expect(decision.status()).toBe(201);
  } finally {
    await admin.context().close();
  }
  return email;
}

export function studentEmail() {
  return "scoutly-e2e-" + randomUUID() + "@cse.nits.ac.in";
}

export async function mailFor(email) {
  const search = new URL("http://127.0.0.1:8025/api/v1/search");
  search.searchParams.set("query", "to:" + email);
  const result = await fetch(search);
  if (!result.ok) throw new Error("Mailpit search failed");
  const { messages } = await result.json();
  return Promise.all(
    messages.map(async ({ ID }) => {
      const message = await fetch(new URL("/api/v1/message/" + ID, search));
      if (!message.ok) throw new Error("Mailpit message lookup failed");
      return message.json();
    }),
  );
}

export async function signIn(page, email, intent) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Account", { exact: true }).selectOption(intent);
  if (intent !== "login")
    await page.getByRole("checkbox", { name: /18 years/ }).check();
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(
    page.getByRole("heading", { name: "Enter your sign-in code" }),
  ).toBeVisible();
  let code;
  await expect
    .poll(async () => {
      const messages = await mailFor(email);
      code = messages
        .map(({ Text }) => Text?.match(/\b\d{6}\b/)?.[0])
        .find(Boolean);
      return Boolean(code);
    })
    .toBe(true);
  await page.getByLabel("Six-digit code").fill(code);
  await page.getByRole("checkbox", { name: /I accept the/ }).check();
  await page.getByRole("button", { name: "Verify and sign in" }).click();
  await expect(page).toHaveURL(
    /\/account\/(?:student|recruiter|platform_admin|college_admin)$/,
  );
}
