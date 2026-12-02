import { afterEach, expect, test, vi } from "vitest";
import webConfig from "../../web/next.config.ts";
import { HttpSecurityMiddleware } from "../dist/security/http-security.js";
import { routeClass } from "../dist/security/route-limits.js";
import { cleanPlainText } from "../dist/security/plain-text.js";
import { readSizedUpload } from "../dist/modules/profiles/project-storage.js";

afterEach(() => vi.unstubAllEnvs());

test("API middleware and Next routing both enforce the production security headers", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("PRIVACY_GRIEVANCE_EMAIL", "privacy@scoutly.example");
  vi.stubEnv("AUTH_ORIGIN", "https://scoutly.example");
  vi.stubEnv("AUTH_SECRET", "synthetic-http-config-used-only-in-the-test");
  vi.stubEnv("CONTACT_ENCRYPTION_KEY", "ba".repeat(32));
  const api = new Headers();
  const next = vi.fn();
  new HttpSecurityMiddleware().use(
    { method: "GET", headers: {} },
    { setHeader: (name, value) => api.set(name, value) },
    next,
  );
  expect(next).toHaveBeenCalledOnce();
  const routes = await webConfig.headers();
  expect(routes[0].source).toBe("/:path*");
  const web = new Headers(
    routes[0].headers.map(({ key, value }) => [key, value]),
  );
  for (const headers of [api, web]) {
    expect(headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(headers.get("strict-transport-security")).toBe("max-age=31536000");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("referrer-policy")).toBe("no-referrer");
  }
});

test("route classes have independent buckets and ignore URL casing", () => {
  expect(routeClass("/AUTH/verify", "POST")).toBe("auth");
  expect(routeClass("/me/privacy/export", "GET")).toBe("privacy");
  expect(
    routeClass("/me/projects/project/uploads/ticket/complete", "POST"),
  ).toBe("uploads");
  expect(routeClass("/me/profile", "GET")).toBe("reads");
  expect(routeClass("/me/profile", "PUT")).toBe("writes");
  expect(routeClass("/health", "GET")).toBeNull();
  expect(routeClass("/auth/policies", "GET")).toBeNull();
  expect(routeClass("/auth/policies", "POST")).toBe("auth");
});

test("plain text sanitizing strips control bytes and preserves text markup", () => {
  expect(cleanPlainText("text\0<b>literal</b>\n\t\u007F👍")).toBe(
    "text<b>literal</b>\n\t👍",
  );
});

test("upload reads stop at the promised byte limit and reject truncated bodies", async () => {
  let cancelled = false;
  const overflow = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
    },
    cancel() {
      cancelled = true;
    },
  });
  await expect(readSizedUpload(overflow, 2)).rejects.toThrow("Size mismatch");
  expect(cancelled).toBe(true);
  const complete = () =>
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2]));
        controller.enqueue(new Uint8Array([3]));
        controller.close();
      },
    });
  expect(await readSizedUpload(complete(), 3)).toEqual(Buffer.from([1, 2, 3]));
  await expect(readSizedUpload(complete(), 4)).rejects.toThrow("Size mismatch");
});
