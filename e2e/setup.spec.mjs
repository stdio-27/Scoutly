import { expect, test } from "@playwright/test";
import { requestContract } from "./request-contract.mjs";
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
  const checked = [];
  const invalid = [];
  page.on("request", (outgoing) => {
    const { pathname } = new URL(outgoing.url());
    if (!pathname.startsWith("/api/") || !outgoing.postData()) return;
    const validate = requestContract(outgoing.method(), pathname);
    checked.push(pathname);
    if (!validate(outgoing.postDataJSON())) invalid.push(pathname);
  });
  await signIn(page, studentEmail(), "student");
  expect(checked).toEqual(["/api/auth/request", "/api/auth/verify"]);
  expect(invalid).toEqual([]);
  const verify = requestContract("POST", "/api/auth/verify");
  expect(
    verify({
      email: "example@nits.ac.in",
      code: "123456",
      acceptPolicies: true,
      policyVersions: { terms: "1", privacy: "1" },
      grievanceEmail: "unexpected@example.test",
    }),
  ).toBe(false);
  expect(
    verify.errors.some(({ keyword }) => keyword === "additionalProperties"),
  ).toBe(true);
  await expect(page.getByText(/college email verified/i)).toBeVisible();
});
