import { expect, test } from "@playwright/test";
import { signIn, studentEmail } from "./fixtures.mjs";

test("real stack signs in with a Mailpit OTP", async ({ page, request }) => {
  const health = await request.get(process.env.SCOUTLY_E2E_API + "/health");
  expect(health.ok()).toBe(true);
  expect(await health.json()).toEqual({ status: "ok" });
  const swagger = await request.get(process.env.SCOUTLY_E2E_API + "/docs-json");
  expect(swagger.ok()).toBe(true);
  expect((await swagger.json()).paths["/health"]).toHaveProperty("get");
  await page.goto("/");
  await expect(
    page.getByRole("region", { name: "Service status" }),
  ).toContainText("Operational");
  const guest = await request.get(process.env.SCOUTLY_E2E_API + "/auth/me");
  expect(guest.status()).toBe(401);
  await signIn(page, studentEmail(), "student");
  await expect(page.getByText(/college email verified/i)).toBeVisible();
});
