import { expect, test, vi } from "vitest";
import { HttpTelemetryMiddleware } from "../dist/security/http-telemetry.js";
import { Telemetry, withRequestId } from "../dist/security/telemetry.js";

test("request correlation uses a new server ID rather than input headers", () => {
  const setHeader = vi.fn();
  const next = vi.fn();
  const middleware = new HttpTelemetryMiddleware();
  middleware.use(
    {
      method: "GET",
      path: "/health",
      headers: { "x-request-id": "incoming@example.test" },
    },
    { setHeader, once: vi.fn(), statusCode: 200 },
    next,
  );
  expect(setHeader).toHaveBeenCalledWith(
    "X-Request-Id",
    expect.stringMatching(/^[a-f0-9-]{36}$/),
  );
  expect(setHeader.mock.calls[0][1]).not.toBe("incoming@example.test");
  expect(next).toHaveBeenCalledOnce();
});

test("JSON logs and Sentry envelopes contain only allowlisted operational fields", async () => {
  const requestId = "895a21bf-3de0-4dfe-8445-438a43c9effe";
  const phone = "+91 555 012 3487";
  const email = "student@example.test";
  const token = "secret-session-cookie";
  const lines = [];
  const send = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  const logger = new Telemetry(
    "api",
    "https://publickey@errors.example.test/sentry/42",
    (line) => lines.push(line),
    send,
  );
  withRequestId(requestId, () => {
    logger.error(new Error(email + " " + phone + " " + token), token, email);
    logger.http(requestId, "GET", "/me/privacy/export?name=" + email, 500, 9.5);
    logger.failure("job_failure", token);
  });
  await logger.flush();
  expect(lines.map((line) => JSON.parse(line).requestId)).toEqual([
    requestId,
    requestId,
    requestId,
  ]);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0][0].href).toBe(
    "https://errors.example.test/sentry/api/42/envelope/",
  );
  const envelope = send.mock.calls[0][1].body
    .split("\n")
    .map((line) => line && JSON.parse(line));
  expect(envelope[1]).toEqual({ type: "event" });
  expect(envelope[2]).toMatchObject({
    message: "Scoutly http_request",
    tags: { component: "api", category: "privacy", status: "500" },
    extra: { request_id: requestId },
  });
  for (const value of [email, phone, token, "/me/privacy/export", "name="]) {
    expect(JSON.stringify(lines)).not.toContain(value);
    expect(JSON.stringify(send.mock.calls)).not.toContain(value);
  }
});
