import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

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
