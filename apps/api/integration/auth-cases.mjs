import { Queue, QueueEvents, Worker } from "bullmq";
import sharp from "sharp";
import { createHmac, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { NestFactory } from "@nestjs/core";
import Redis from "ioredis";
import pg from "pg";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { registerApplicationTests } from "./application-cases.mjs";
const require = createRequire(import.meta.url);
const { AppModule } = require("../dist/app.module.js");
const {
  AdminMailService,
} = require("../dist/modules/admin/admin-mail.service.js");
const {
  GitHubClient,
  GitHubRateLimit,
} = require("../dist/modules/github/github-client.js");
const {
  GitHubImportService,
} = require("../dist/modules/github/github-import.service.js");
const { MailService } = require("../dist/modules/auth/mail.service.js");
const {
  MatchingService,
} = require("../dist/modules/matching/matching.service.js");
const { DatabaseService } = require("../dist/database/database.service.js");
const {
  OpeningsService,
} = require("../dist/modules/openings/openings.service.js");
const {
  ProfilesService,
} = require("../dist/modules/profiles/profiles.service.js");

const origin = "http://localhost:3000";
const proxySecret = "scoutly-test-proxy-secret-at-least-32";
const authSecret = "scoutly-test-auth-secret-at-least-32";
const address = (domain) => randomBytes(12).toString("hex") + "@" + domain;
const ipAddress = () =>
  "2001:db8:" +
  randomBytes(2).toString("hex") +
  "::" +
  randomBytes(2).toString("hex");
const accessCookie = "__Host-scoutly-access";
const refreshCookie = "__Host-scoutly-refresh";

function percentiles(samples) {
  const ordered = [...samples].sort((a, b) => a - b);
  const at = (fraction) => ordered[Math.ceil(fraction * ordered.length) - 1];
  return { p50: at(0.5), p95: at(0.95), max: at(1) };
}

function displayTimings({ p50, p95, max }) {
  return { p50: Math.round(p50), p95: Math.round(p95), max: Math.round(max) };
}

function cookieFrom(response, name) {
  return response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(name + "="))
    ?.split(";")[0];
}

export function registerAuthTests(getDatabaseUrls) {
  let app;
  let db;
  let redis;
  const deliveries = new Map();
  const queueName = "scoutly-test-" + randomBytes(8).toString("hex");

  beforeAll(async () => {
    const { runtimeUrl, adminUrl } = getDatabaseUrls();
    db = new pg.Pool({ connectionString: adminUrl });
    redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6380");
    vi.stubEnv("DATABASE_URL", runtimeUrl);
    vi.stubEnv("SCOUTLY_QUEUE_NAME", queueName);
    vi.stubEnv("AUTH_SECRET", authSecret);
    vi.stubEnv("RECRUITER_SCOPE", "all");
    vi.stubEnv("DISCOVERY_REQUESTS_PER_MINUTE", "60");
    vi.stubEnv("APPLICATION_OPEN_LIMIT", "3");
    vi.stubEnv("APPLICATION_MIN_MUST_COVERAGE", "0.5");
    vi.stubEnv("CONTACT_INVITES_PER_DAY", "20");
    vi.stubEnv("CONTACT_OUTREACH_PER_DAY", "5");
    vi.stubEnv("OUTBOX_RETENTION_HOURS", "168");
    vi.stubEnv("OUTBOX_MAX_ATTEMPTS", "8");
    vi.stubEnv("AUTH_ORIGIN", origin);
    vi.stubEnv("AUTH_PROXY_SECRET", proxySecret);
    vi.stubEnv("AUTH_OTP_EMAIL_LIMIT", "3");
    vi.stubEnv("AUTH_OTP_IP_LIMIT", "3");
    vi.stubEnv("AUTH_REFRESH_GRACE_MS", "1000");
    try {
      app = await NestFactory.create(AppModule, {
        logger: false,
        abortOnError: false,
      });
      vi.spyOn(app.get(MailService), "sendSignInCode").mockImplementation(
        async (email, code) => {
          deliveries.set(email, [...(deliveries.get(email) ?? []), code]);
        },
      );
      await app.listen(0, "127.0.0.1");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    await db?.end();
  });

  async function http(
    operation,
    { method = "POST", body, cookie, from = origin, ip = ipAddress() } = {},
  ) {
    const headers = {
      ...(from ? { origin: from } : {}),
      ...(cookie ? { cookie } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
      "x-scoutly-client-ip": ip,
      "x-scoutly-client-signature": createHmac("sha256", proxySecret)
        .update(ip)
        .digest("hex"),
    };
    return fetch(
      (await app.getUrl()) +
        (operation.startsWith("/") ? operation : "/auth/" + operation),
      {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      },
    );
  }

  async function request(email, intent = "student", ip) {
    const response = await http("request", {
      body: {
        email,
        intent,
        ...(intent === "login" ? {} : { ageConfirmed: true }),
      },
      ip,
    });
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("");
    return deliveries.get(email)?.at(-1);
  }

  const verify = (email, code) =>
    http("verify", { body: { email, code, acceptPolicies: true } });

  test.each([
    "nits.ac.in",
    "cse.nits.ac.in",
    "ee.nits.ac.in",
    "group.nits.ac.in",
  ])(
    "registers college email %s and saves the suggested department only after confirmation",
    async (domain) => {
      const email = address(domain);
      const response = await verify(email, await request(email));
      expect(response.status).toBe(204);
      expect(response.headers.getSetCookie()).toHaveLength(2);
      for (const cookie of response.headers.getSetCookie()) {
        expect(cookie).toMatch(/; HttpOnly/);
        expect(cookie).toMatch(/; Secure/);
        expect(cookie).toMatch(/; SameSite=Lax/);
        expect(cookie).toMatch(/; Path=\//);
      }
      const cookie = cookieFrom(response, accessCookie);
      const me = await http("me", { method: "GET", cookie });
      const suggestion = domain.startsWith("cse.")
        ? "Computer Science and Engineering"
        : domain.startsWith("ee.")
          ? "Electrical Engineering"
          : null;
      expect(me.status).toBe(200);
      expect(await me.json()).toEqual({
        role: "student",
        collegeEmailVerified: true,
        department: null,
        departmentSuggestion: suggestion,
      });
      if (suggestion) {
        const update = {
          method: "PATCH",
          cookie,
          body: { department: suggestion },
        };
        expect(
          (
            await http("department", {
              ...update,
              from: "https://other.example",
            })
          ).status,
        ).toBe(403);
        expect((await http("department", update)).status).toBe(204);
        expect(
          await (await http("me", { method: "GET", cookie })).json(),
        ).toMatchObject({
          department: suggestion,
          departmentSuggestion: null,
        });
      }
    },
  );

  test.each(["evilnits.ac.in", "nits.ac.in.evil.com", "nits.sc.in"])(
    "rejects student signup on %s",
    async (domain) => {
      const email = address(domain);
      expect((await verify(email, await request(email))).status).toBe(401);
      const found = await db.query(
        "SELECT 1 FROM public.users WHERE email = $1",
        [email],
      );
      expect(found.rowCount).toBe(0);
    },
  );

  test("a returning student must also verify an email allowed by their college", async () => {
    const email = address("evilnits.ac.in");
    await db.query(
      "INSERT INTO public.users (email, role, college_id) SELECT $1, 'student', id FROM public.colleges WHERE slug = 'nit-silchar'",
      [email],
    );
    expect((await verify(email, await request(email, "login"))).status).toBe(
      401,
    );
    const user = await db.query(
      "SELECT email_verified_at FROM public.users WHERE email = $1",
      [email],
    );
    expect(user.rows).toEqual([{ email_verified_at: null }]);
  });

  test("recruiter signup requires company email, starts pending, and cannot change a student department", async () => {
    expect(await request(address("gmail.com"), "recruiter")).toBeUndefined();
    const email = address("company.example");
    const verified = await verify(email, await request(email, "recruiter"));
    expect(verified.status).toBe(204);
    const pending = await db.query(
      "SELECT r.approval_status FROM public.recruiters r JOIN public.users u ON u.id = r.user_id WHERE u.email = $1",
      [email],
    );
    expect(pending.rows).toEqual([{ approval_status: "pending" }]);
    const cookie = cookieFrom(verified, accessCookie);
    expect(
      (
        await http("department", {
          method: "PATCH",
          cookie,
          body: { department: "Denied" },
        })
      ).status,
    ).toBe(403);
    expect((await http("me", { method: "GET" })).status).toBe(401);
    expect((await http("logout", { from: null })).status).toBe(403);
  });

  test("OTP requests use generic responses and are rate-limited by both email and IP", async () => {
    const issued = address("nits.ac.in");
    const code = await request(issued);
    expect((await verify(issued, code)).status).toBe(204);
    expect(await request(issued, "login")).toMatch(/^\d{6}$/);
    expect(await request(issued, "login")).toMatch(/^\d{6}$/);
    await request(issued, "login");
    expect(deliveries.get(issued)).toHaveLength(3);

    const ip = ipAddress();
    for (let count = 0; count < 3; count++) {
      expect(await request(address("nits.ac.in"), "login", ip)).toMatch(
        /^\d{6}$/,
      );
    }
    expect(await request(address("nits.ac.in"), "login", ip)).toBeUndefined();
  });

  test("uses a ten-minute, single-use OTP and invalidates earlier codes and exhausted attempts", async () => {
    const email = address("nits.ac.in");
    const previous = await request(email);
    const current = await request(email);
    expect(previous).not.toBe(current);
    expect((await verify(email, previous)).status).toBe(401);
    const results = await Promise.all([
      verify(email, current),
      verify(email, current),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([204, 401]);

    const limited = address("nits.ac.in");
    const valid = await request(limited);
    const wrong = (Number(valid) + 1).toString().slice(-6).padStart(6, "0");
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await verify(limited, wrong)).status).toBe(401);
    }
    expect((await verify(limited, valid)).status).toBe(401);

    const expired = address("nits.ac.in");
    const expires = await request(expired);
    const digest = createHmac("sha256", authSecret)
      .update("address\0" + expired)
      .digest("hex");
    const key = "scoutly:auth:otp:" + digest;
    const stored = await redis.hgetall(key);
    expect(stored).toMatchObject({
      nonce: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      hash: expect.stringMatching(/^[a-f0-9]{64}$/),
      intent: "student",
      attempts: "0",
      age_declared: "yes",
    });
    expect(Object.keys(stored).sort()).toEqual([
      "age_declared",
      "attempts",
      "hash",
      "intent",
      "nonce",
    ]);
    expect(await redis.ttl(key)).toBeGreaterThanOrEqual(595);
    await redis.pexpire(key, 5);
    await delay(20);
    expect((await verify(expired, expires)).status).toBe(401);
  });

  test("rotates refresh cookies, tolerates concurrent refreshes, revokes the family on reuse, and logs out", async () => {
    const email = address("nits.ac.in");
    const login = await verify(email, await request(email));
    const old = cookieFrom(login, refreshCookie);
    const oldAccess = cookieFrom(login, accessCookie);
    const pair = await Promise.all([
      http("refresh", { cookie: old }),
      http("refresh", { cookie: old }),
    ]);
    expect(pair.map(({ status }) => status).sort()).toEqual([204, 409]);
    const winner = pair.find(({ status }) => status === 204);
    const rotated = cookieFrom(winner, refreshCookie);
    expect(rotated).not.toBe(old);
    expect(
      pair.find(({ status }) => status === 409).headers.getSetCookie(),
    ).toHaveLength(0);
    expect(
      (await http("me", { method: "GET", cookie: oldAccess })).status,
    ).toBe(200);

    await delay(1150);
    expect((await http("refresh", { cookie: old })).status).toBe(401);
    expect((await http("refresh", { cookie: rotated })).status).toBe(401);
    expect(
      (await http("me", { method: "GET", cookie: oldAccess })).status,
    ).toBe(401);

    const next = await verify(email, await request(email, "login"));
    const end = await http("logout", {
      cookie: cookieFrom(next, refreshCookie),
    });
    expect(end.status).toBe(204);
    expect(end.headers.getSetCookie()).toHaveLength(2);
    expect(
      (
        await http("me", {
          method: "GET",
          cookie: cookieFrom(next, accessCookie),
        })
      ).status,
    ).toBe(401);
  });

  test("pre-identity function has a fixed search path and the dedicated owner cannot access unrelated data", async () => {
    const { runtimeUrl } = getDatabaseUrls();
    const runtime = new pg.Client({ connectionString: runtimeUrl });
    await runtime.connect();
    try {
      const { rows } = await runtime.query(`
        SELECT p.pronargs, p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) AS owner,
          ARRAY(SELECT pg_get_userbyid(grantee)::text
            FROM aclexplode(p.proacl) WHERE privilege_type = 'EXECUTE' AND grantee <> p.proowner) AS executors
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'scoutly_auth' AND p.proname = 'complete_sign_in'
        ORDER BY p.pronargs
      `);
      expect(rows).toEqual([
        {
          pronargs: 2,
          prosecdef: false,
          proconfig: ["search_path=pg_catalog"],
          owner: "scoutly_auth_owner",
          executors: ["scoutly_app"],
        },
        {
          pronargs: 3,
          prosecdef: true,
          proconfig: ["search_path=pg_catalog, pg_temp"],
          owner: "scoutly_auth_owner",
          executors: ["scoutly_app"],
        },
      ]);
      const forbidden = await runtime.query(
        "SELECT * FROM scoutly_auth.complete_sign_in($1, 'platform_admin', true)",
        [address("nits.ac.in")],
      );
      expect(forbidden.rows).toEqual([]);
      const signup = await runtime.query(
        "SELECT * FROM scoutly_auth.complete_sign_in($1, 'student', true)",
        [address("nits.ac.in")],
      );
      expect(Object.keys(signup.rows[0]).sort()).toEqual([
        "account_role",
        "tenant_id",
        "user_id",
      ]);
      expect(
        (await runtime.query("SELECT id FROM public.student_profiles")).rows,
      ).toEqual([]);
    } finally {
      await runtime.end();
    }

    const restricted = await db.connect();
    try {
      for (const operation of [
        "SELECT * FROM public.student_profiles",
        "INSERT INTO public.audit_logs (action, resource_type) VALUES ('forbidden', 'test')",
        "UPDATE public.users SET role = 'platform_admin'",
        "DELETE FROM public.users",
      ]) {
        await restricted.query("BEGIN");
        try {
          await restricted.query("SET LOCAL ROLE scoutly_auth_owner");
          await expect(restricted.query(operation)).rejects.toMatchObject({
            code: "42501",
          });
        } finally {
          await restricted.query("ROLLBACK");
        }
      }
    } finally {
      restricted.release();
    }
  });

  test("sign-up requires an explicit adult declaration and exposes the configured public grievance address", async () => {
    const email = address("nits.ac.in");
    for (const input of [{}, { ageConfirmed: false }]) {
      expect(
        (
          await http("request", {
            body: { email, intent: "student", ...input },
          })
        ).status,
      ).toBe(400);
    }
    expect(
      (
        await http("request", {
          body: { email: address("example.test"), intent: "recruiter" },
        })
      ).status,
    ).toBe(400);
    const { runtimeUrl } = getDatabaseUrls();
    const runtime = new pg.Client({ connectionString: runtimeUrl });
    await runtime.connect();
    try {
      expect(
        (
          await runtime.query(
            "SELECT * FROM scoutly_auth.complete_sign_in($1,'student')",
            [email],
          )
        ).rowCount,
      ).toBe(0);
      expect(
        (
          await runtime.query(
            "SELECT * FROM scoutly_auth.complete_sign_in($1,'student',false)",
            [email],
          )
        ).rowCount,
      ).toBe(0);
    } finally {
      await runtime.end();
    }
    expect(
      (await db.query("SELECT id FROM public.users WHERE email=$1", [email]))
        .rowCount,
    ).toBe(0);
    const signed = await verify(email, await request(email));
    expect(signed.status).toBe(204);
    const { rows } = await db.query(
      "SELECT adult_declared_at FROM public.users WHERE email=$1",
      [email],
    );
    expect(rows[0].adult_declared_at).toBeInstanceOf(Date);
    expect((await verify(email, await request(email, "login"))).status).toBe(
      204,
    );
    expect(
      (
        await db.query(
          "SELECT adult_declared_at FROM public.users WHERE email=$1",
          [email],
        )
      ).rows,
    ).toEqual(rows);
    const policies = await http("policies", { method: "GET" });
    expect(policies.status).toBe(200);
    expect(await policies.json()).toMatchObject({
      grievanceEmail:
        process.env.PRIVACY_GRIEVANCE_EMAIL ?? "privacy@example.test",
    });
  });

  test("requires acceptance and records terms and privacy once across sign-ins", async () => {
    const email = address("nits.ac.in");
    const code = await request(email);
    expect(
      (await http("verify", { body: { email, code, acceptPolicies: false } }))
        .status,
    ).toBe(400);
    expect((await verify(email, code)).status).toBe(204);
    expect((await verify(email, await request(email, "login"))).status).toBe(
      204,
    );
    const { rows } = await db.query(
      "SELECT c.document, c.version FROM public.consent_records c JOIN public.users u ON u.id = c.user_id WHERE u.email = $1 ORDER BY c.document",
      [email],
    );
    expect(rows).toEqual([
      { document: "privacy", version: "1" },
      { document: "terms", version: "1" },
    ]);
  });

  test("Redis outage leaves policy and liveness reads available and fails protected HTTP routes closed", async () => {
    const email = address("nits.ac.in");
    const signed = await verify(email, await request(email));
    const cookie = cookieFrom(signed, accessCookie);
    expect((await http("me", { method: "GET", cookie })).status).toBe(200);
    const unavailable = createServer((socket) => socket.destroy());
    await new Promise((resolve, reject) => {
      unavailable.once("error", reject);
      unavailable.listen(0, "127.0.0.1", resolve);
    });
    vi.stubEnv("DATABASE_URL", getDatabaseUrls().runtimeUrl);
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:" + unavailable.address().port);
    vi.stubEnv("AUTH_SECRET", authSecret);
    vi.stubEnv("AUTH_ORIGIN", origin);
    let offline;
    try {
      offline = await NestFactory.create(AppModule, {
        logger: false,
        abortOnError: false,
      });
      const sendCode = vi.spyOn(offline.get(MailService), "sendSignInCode");
      await offline.listen(0, "127.0.0.1");
      const url = await offline.getUrl();
      const health = await fetch(url + "/health");
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ status: "ok" });
      expect((await fetch(url + "/auth/policies")).status).toBe(200);
      const protectedRequests = [
        fetch(url + "/auth/request", {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({ email, intent: "login" }),
        }),
        fetch(url + "/profiles/unavailable-profile"),
        fetch(url + "/auth/me", { headers: { cookie } }),
      ];
      for (const response of await Promise.all(protectedRequests)) {
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({
          message: "Request protection is temporarily unavailable.",
        });
        expect(response.headers.getSetCookie()).toEqual([]);
      }
      expect(sendCode).not.toHaveBeenCalled();
    } finally {
      await offline?.close();
      await new Promise((resolve) => unavailable.close(resolve));
      vi.unstubAllEnvs();
    }
  }, 20000);

  test("credentialed CORS is exact and Redis route limits isolate reads from writes and exports", async () => {
    const email = address("nits.ac.in");
    const cookie = cookieFrom(
      await verify(email, await request(email)),
      accessCookie,
    );
    vi.stubEnv("DATABASE_URL", getDatabaseUrls().runtimeUrl);
    vi.stubEnv("AUTH_SECRET", authSecret);
    vi.stubEnv("AUTH_ORIGIN", origin);
    vi.stubEnv("ROUTE_WRITES_PER_MINUTE", "2");
    vi.stubEnv("ROUTE_PRIVACY_PER_MINUTE", "1");
    let limited;
    try {
      limited = await NestFactory.create(AppModule, {
        logger: false,
        abortOnError: false,
      });
      await limited.listen(0, "127.0.0.1");
      const url = await limited.getUrl();
      const path = "/me/contacts/preferences";
      const preflight = (from, header = "Content-Type") =>
        fetch(url + path, {
          method: "OPTIONS",
          headers: {
            origin: from,
            "access-control-request-method": "PUT",
            "access-control-request-headers": header,
          },
        });
      const allowed = await preflight(origin);
      expect(allowed.status).toBe(204);
      expect(allowed.headers.get("access-control-allow-origin")).toBe(origin);
      expect(allowed.headers.get("access-control-allow-credentials")).toBe(
        "true",
      );
      expect(allowed.headers.get("x-content-type-options")).toBe("nosniff");
      const rejected = await preflight("https://outside.example");
      expect(rejected.status).toBe(403);
      expect(rejected.headers.get("access-control-allow-origin")).toBeNull();
      expect((await preflight(origin, "X-Arbitrary-Header")).status).toBe(403);
      const write = (from) =>
        fetch(url + path, {
          method: "PUT",
          headers: { cookie, origin: from, "content-type": "application/json" },
          body: JSON.stringify({
            shareEmail: false,
            phone: null,
            linkedin: null,
          }),
        });
      expect((await write("https://outside.example")).status).toBe(403);
      const attempts = await Promise.all([
        write(origin),
        write(origin),
        write(origin),
      ]);
      expect(attempts.map(({ status }) => status).sort()).toEqual([
        200, 200, 429,
      ]);
      expect(
        Number(
          attempts
            .find(({ status }) => status === 429)
            .headers.get("retry-after"),
        ),
      ).toBeGreaterThan(0);
      const read = (route) => fetch(url + route, { headers: { cookie } });
      expect((await read("/me/privacy/export")).status).toBe(200);
      expect((await read("/me/privacy/export")).status).toBe(429);
      expect((await read("/me/profile")).status).toBe(200);
    } finally {
      vi.unstubAllEnvs();
      await limited?.close();
    }
  });

  test("only platform administrators can read and resolve reports in the authenticated moderation queue", async () => {
    const email = address("moderator.example");
    const studentEmail = address("nits.ac.in");
    await db.query(
      "INSERT INTO public.users (email,role) VALUES ($1,'platform_admin')",
      [email],
    );
    const adminCookie = cookieFrom(
      await verify(email, await request(email, "login")),
      accessCookie,
    );
    const studentCookie = cookieFrom(
      await verify(studentEmail, await request(studentEmail)),
      accessCookie,
    );
    const result = await db.query(
      `
      INSERT INTO public.safety_reports(reporter_user_id,college_id,target_type,target_ref,reason,notes)
      SELECT id,college_id,'profile','synthetic-target','spam','synthetic notes' FROM public.users WHERE email=$1 RETURNING id
    `,
      [studentEmail],
    );
    const id = result.rows[0].id;
    const read = (cookie) =>
      http("/admin/moderation", { method: "GET", cookie });
    const resolve = (cookie) =>
      http("/admin/moderation/" + id, {
        method: "PATCH",
        cookie,
        body: { status: "dismissed" },
      });
    expect((await read(studentCookie)).status).toBe(403);
    expect((await resolve(studentCookie)).status).toBe(403);
    const queue = await read(adminCookie);
    expect(queue.headers.get("cache-control")).toBe("no-store");
    expect(await queue.json()).toContainEqual(
      expect.objectContaining({
        id,
        target: "synthetic-target",
        notes: "synthetic notes",
      }),
    );
    expect((await resolve(adminCookie)).status).toBe(204);
    expect((await resolve(adminCookie)).status).toBe(404);
    expect(await (await read(adminCookie)).json()).not.toContainEqual(
      expect.objectContaining({ id }),
    );
    const audit = await db.query(
      "SELECT metadata FROM public.audit_logs WHERE resource_id=$1 AND action='safety_report_dismissed'",
      [id],
    );
    expect(audit.rows).toEqual([{ metadata: {} }]);
  });

  test("existing accounts can exercise data rights without accepting current policies", async () => {
    const email = address("privacy-admin.example");
    await db.query(
      "INSERT INTO public.users (email, role) VALUES ($1,'platform_admin')",
      [email],
    );
    const code = await request(email, "login");
    const session = await http("verify-for-data-rights", {
      body: { email, code },
    });
    expect(session.status).toBe(204);
    const cookie = cookieFrom(session, accessCookie);
    const read = (route) => http(route, { method: "GET", cookie });
    expect((await read("/admin/users")).status).toBe(403);
    const data = await read("/me/privacy/export");
    expect(data.status).toBe(200);
    expect((await data.json()).account).toMatchObject({
      email,
      consentRecords: [],
    });
  });

  test("a policy version bump gates an existing session until current versions are accepted", async () => {
    const email = address("nits.ac.in");
    const cookie = cookieFrom(
      await verify(email, await request(email)),
      accessCookie,
    );
    vi.stubEnv("DATABASE_URL", getDatabaseUrls().runtimeUrl);
    vi.stubEnv("AUTH_SECRET", authSecret);
    vi.stubEnv("AUTH_ORIGIN", origin);
    vi.stubEnv("AUTH_TERMS_VERSION", "2");
    vi.stubEnv("AUTH_PRIVACY_VERSION", "1");
    let upgraded;
    try {
      upgraded = await NestFactory.create(AppModule, {
        logger: false,
        abortOnError: false,
      });
      await upgraded.listen(0, "127.0.0.1");
      const url = await upgraded.getUrl();
      const send = (path, body) =>
        fetch(url + path, {
          method: body ? "PUT" : "GET",
          headers: { cookie, origin, "content-type": "application/json" },
          body: body && JSON.stringify(body),
        });
      expect((await send("/auth/me")).status).toBe(200);
      expect((await send("/me/profile")).status).toBe(403);
      const policy = await send("/auth/consent");
      expect(policy.headers.get("cache-control")).toBe("no-store");
      expect(await policy.json()).toEqual({
        versions: { terms: "2", privacy: "1" },
        required: true,
      });
      const accept = (terms) =>
        send("/auth/consent", {
          acceptPolicies: true,
          policyVersions: { terms, privacy: "1" },
        });
      expect((await accept("1")).status).toBe(409);
      expect((await accept("2")).status).toBe(204);
      expect((await accept("2")).status).toBe(204);
      expect((await send("/me/profile")).status).toBe(200);
      const { rows } = await db.query(
        "SELECT c.document, c.version FROM public.consent_records c JOIN public.users u ON u.id = c.user_id WHERE u.email = $1 ORDER BY c.document,c.version",
        [email],
      );
      expect(rows).toEqual([
        { document: "privacy", version: "1" },
        { document: "terms", version: "1" },
        { document: "terms", version: "2" },
      ]);
    } finally {
      vi.unstubAllEnvs();
      await upgraded?.close();
    }
  });

  async function proofStudent(email) {
    return cookieFrom(await verify(email, await request(email)), accessCookie);
  }

  function proofProfile() {
    return {
      handle: "proof-" + randomBytes(8).toString("hex"),
      headline: "Software builder",
      bio: "I build reproducible tools.",
      department: "Computer Science",
      graduationYear: 2027,
      visibility: "hidden",
      skills: [" TypeScript ", "typescript", "C++", "C#"],
    };
  }

  async function profilePair() {
    const owner = address("nits.ac.in");
    const peer = address("ee.nits.ac.in");
    const [a, b] = await Promise.all([owner, peer].map(proofStudent));
    return { a, b, body: proofProfile() };
  }

  test("validates profile edits and isolates profile ownership", async () => {
    const { a, b, body } = await profilePair();
    const invalidProfiles = await Promise.all(
      [
        { ...body, graduationYear: 99 },
        { ...body, userId: "fake" },
      ].map((invalid) =>
        http("/me/profile", { method: "PUT", cookie: a, body: invalid }),
      ),
    );
    expect(invalidProfiles.map(({ status }) => status)).toEqual([400, 400]);
    const profile = await http("/me/profile", {
      method: "PUT",
      cookie: a,
      body,
    });
    expect(profile.status).toBe(200);
    expect(await profile.json()).toMatchObject({
      completeness: 86,
      skills: ["C#", "C++", "TypeScript"],
    });
    expect(
      (await http("/me/profile", { method: "PUT", cookie: b, body })).status,
    ).toBe(409);
    const [peerProfile, skills] = await Promise.all([
      http("/me/profile", { method: "GET", cookie: b }),
      http("/skills?q=TYPE", { method: "GET", cookie: a }),
    ]);
    expect(await peerProfile.json()).toMatchObject({ handle: "" });
    expect(await skills.json()).toEqual([
      { name: "TypeScript", slug: "typescript" },
    ]);
  });

  const draft = {
    title: "Private draft",
    description: "",
    techStack: [],
    repoUrl: null,
    demoUrl: null,
    skills: [],
    status: "draft",
  };
  const publicProject = {
    ...draft,
    title: "Published proof",
    status: "published",
    skills: ["C++"],
    repoUrl: "https://example.test/proof",
  };

  test("validates project edits and isolates project ownership", async () => {
    const { a, b, body } = await profilePair();
    expect(
      (await http("/me/profile", { method: "PUT", cookie: a, body })).status,
    ).toBe(200);
    const [invalidProject, d] = await Promise.all([
      http("/me/projects", {
        cookie: a,
        body: { ...draft, repoUrl: "javascript:alert(1)" },
      }),
      http("/me/projects", { cookie: a, body: draft }),
    ]);
    expect(invalidProject.status).toBe(400);
    expect(d.status).toBe(200);
    const published = await http("/me/projects", {
      cookie: a,
      body: publicProject,
    });
    expect(published.status).toBe(200);
    const { id } = await published.json();
    const projectPath = "/me/projects/" + id;
    const [peerGet, peerEdit, peerDelete, peerProjects] = await Promise.all([
      ...["GET", "PUT", "DELETE"].map((method) =>
        http(projectPath, {
          method,
          cookie: b,
          ...(method === "PUT" ? { body: publicProject } : {}),
        }),
      ),
      http("/me/projects", { method: "GET", cookie: b }),
    ]);
    expect([peerGet.status, peerEdit.status, peerDelete.status]).toEqual([
      404, 404, 404,
    ]);
    expect(await peerProjects.json()).toEqual([]);
    expect(
      (
        await http(projectPath, {
          method: "PUT",
          cookie: a,
          body: { ...publicProject, skills: ["C#"] },
        })
      ).status,
    ).toBe(200);
    const [complete, updated] = await Promise.all([
      http("/me/profile", { method: "GET", cookie: a }),
      http(projectPath, { method: "GET", cookie: a }),
    ]);
    expect(await complete.json()).toMatchObject({ completeness: 100 });
    expect(await updated.json()).toMatchObject({ skills: ["C#"] });
  });

  test("publishes only permitted proof and audits public profile views", async () => {
    const a = await proofStudent(address("nits.ac.in"));
    const body = proofProfile();
    const { handle } = body;
    expect(
      (await http("/me/profile", { method: "PUT", cookie: a, body })).status,
    ).toBe(200);
    const [published, privateDraft] = await Promise.all([
      http("/me/projects", {
        cookie: a,
        body: { ...publicProject, skills: ["C#"] },
      }),
      http("/me/projects", { cookie: a, body: draft }),
    ]);
    expect(published.status).toBe(200);
    expect(privateDraft.status).toBe(200);
    const { id } = await published.json();
    const projectPath = "/me/projects/" + id;
    const url = "/profiles/" + handle;
    expect((await http(url, { method: "GET" })).status).toBe(404);
    expect(
      (
        await http("/me/profile", {
          method: "PUT",
          cookie: a,
          body: { ...body, visibility: "recruiters_only" },
        })
      ).status,
    ).toBe(200);
    expect((await http(url, { method: "GET" })).status).toBe(404);
    expect(
      (
        await http("/me/profile", {
          method: "PUT",
          cookie: a,
          body: { ...body, visibility: "public" },
        })
      ).status,
    ).toBe(200);
    const view = await http(url, { method: "GET" });
    expect(view.status).toBe(200);
    const publicData = await view.json();
    expect(Object.keys(publicData).sort()).toEqual([
      "bio",
      "department",
      "graduationYear",
      "handle",
      "headline",
      "projects",
      "skills",
    ]);
    expect(publicData.projects).toHaveLength(1);
    expect(publicData.projects[0]).toMatchObject({
      id,
      title: "Published proof",
      skills: ["C#"],
    });
    const audit = await db.query(
      "SELECT count(*)::int AS count FROM public.audit_logs a JOIN public.student_profiles p ON p.id = a.resource_id WHERE p.handle = $1 AND a.action = 'view' AND a.actor_user_id IS NULL",
      [handle],
    );
    expect(audit.rows[0].count).toBe(1);
    expect(
      (await http(projectPath, { method: "DELETE", cookie: a })).status,
    ).toBe(204);
    const [removed, publicAfterRemoval] = await Promise.all([
      http(projectPath, { method: "GET", cookie: a }),
      http(url, { method: "GET" }),
    ]);
    expect(removed.status).toBe(404);
    expect(await publicAfterRemoval.json()).toMatchObject({
      projects: [],
    });
    expect(
      (await http("/me/profile", { method: "PUT", cookie: a, body })).status,
    ).toBe(200);
    expect((await http(url, { method: "GET" })).status).toBe(404);
  });

  test("GitHub verifies ownership, skips forks and archives, retries without overwriting edits, and disconnects", async () => {
    const account = { id: 4321, login: "public-owner" };
    const baseRepo = {
      id: 123,
      name: "source-repo",
      description: "Proof",
      html_url: "https://github.com/public-owner/source-repo",
      language: "TypeScript",
      topics: ["automation"],
      stargazers_count: 4,
      pushed_at: "2026-01-03T00:00:00Z",
      fork: false,
      archived: false,
      private: false,
      owner: account,
    };
    const provider = app.get(GitHubClient);
    const authorizationUrl = vi
      .spyOn(provider, "authorizationUrl")
      .mockImplementation(
        (state) => "https://github.com/example?state=" + state,
      );
    const verifyOwnership = vi
      .spyOn(provider, "verifyOwnership")
      .mockResolvedValue(account);
    const repositories = vi
      .spyOn(provider, "repositories")
      .mockRejectedValueOnce(new GitHubRateLimit(Date.now() + 1500))
      .mockResolvedValue([
        baseRepo,
        { ...baseRepo, id: 124, name: "fork", fork: true },
        { ...baseRepo, id: 125, name: "archive", archived: true },
      ]);
    const languages = vi
      .spyOn(provider, "languages")
      .mockResolvedValue(["TypeScript", "CSS"]);
    const connection = new Redis(
      process.env.REDIS_URL ?? "redis://127.0.0.1:6380",
      { maxRetriesPerRequest: null },
    );
    const importer = app.get(GitHubImportService);
    const worker = new Worker(
      queueName,
      (job, token) => importer.run(job, token),
      { connection },
    );
    try {
      const owner = address("nits.ac.in");
      const peer = address("nits.ac.in");
      const a = cookieFrom(
        await verify(owner, await request(owner)),
        accessCookie,
      );
      const b = cookieFrom(
        await verify(peer, await request(peer)),
        accessCookie,
      );
      const launch = await http("/me/github/connect", { cookie: a });
      const { url } = await launch.json();
      const state = new URL(url).searchParams.get("state");
      expect(
        (
          await http("/me/github/callback", {
            cookie: b,
            body: { code: "code", state },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await http("/me/github/callback", {
            cookie: a,
            body: { code: "code", state },
          })
        ).status,
      ).toBe(201);
      expect(
        (
          await http("/me/github/callback", {
            cookie: a,
            body: { code: "code", state },
          })
        ).status,
      ).toBe(400);
      async function runImport(selected = [], includeDefault = true) {
        const started = await http("/me/github/imports", {
          cookie: a,
          body: { selected, includeDefault },
        });
        expect(started.status).toBe(201);
        const { id } = await started.json();
        const path = "/me/github/imports/" + id;
        expect((await http(path, { method: "GET", cookie: b })).status).toBe(
          404,
        );
        for (let i = 0; i < 80; i++) {
          const status = await (
            await http(path, { method: "GET", cookie: a })
          ).json();
          if (status.state === "completed" || status.state === "failed")
            return status;
          await delay(75);
        }
        throw new Error("GitHub job did not finish");
      }
      const first = await runImport();
      expect(first).toMatchObject({ state: "completed", imported: 1 });
      expect(first.skipped.map(({ id }) => id)).toEqual(["124", "125"]);
      expect(repositories.mock.calls.length).toBeGreaterThanOrEqual(2);
      const [draft] = await (
        await http("/me/projects", { method: "GET", cookie: a })
      ).json();
      expect(draft).toMatchObject({
        status: "draft",
        source: "github",
        skills: [],
        suggestedSkills: ["TypeScript", "CSS", "automation"],
      });
      const { id, description, techStack, repoUrl, demoUrl, status, skills } =
        draft;
      expect(
        (
          await http("/me/projects/" + id, {
            method: "PUT",
            cookie: a,
            body: {
              title: "Student edit",
              description,
              techStack,
              repoUrl,
              demoUrl,
              status,
              skills,
            },
          })
        ).status,
      ).toBe(200);
      expect(await runImport()).toMatchObject({
        state: "completed",
        imported: 0,
      });
      expect(
        await (
          await http("/me/projects/" + id, { method: "GET", cookie: a })
        ).json(),
      ).toMatchObject({ title: "Student edit" });
      expect(await runImport(["124"], false)).toMatchObject({
        state: "completed",
        imported: 1,
      });
      const { rows } = await db.query(
        "SELECT github_repo_id, github_owner FROM public.projects WHERE id = $1",
        [id],
      );
      expect(rows).toEqual([
        { github_repo_id: "123", github_owner: "public-owner" },
      ]);
      expect(
        (
          await http("/me/github", {
            method: "DELETE",
            cookie: a,
            body: { deleteDrafts: true },
          })
        ).status,
      ).toBe(200);
      expect(
        await (await http("/me/github", { method: "GET", cookie: a })).json(),
      ).toEqual({ login: null });
      expect(
        await (await http("/me/projects", { method: "GET", cookie: a })).json(),
      ).toEqual([]);
    } finally {
      try {
        await worker.close();
      } finally {
        connection.disconnect();
        authorizationUrl.mockRestore();
        verifyOwnership.mockRestore();
        repositories.mockRestore();
        languages.mockRestore();
      }
    }
  }, 20000);

  test.skipIf(process.env.RUN_STORAGE_TESTS !== "1")(
    "uses real storage, isolates upload tickets and rejects expiry and replacement",
    async () => {
      const owner = address("nits.ac.in");
      const peer = address("nits.ac.in");
      const a = cookieFrom(
        await verify(owner, await request(owner)),
        accessCookie,
      );
      const b = cookieFrom(
        await verify(peer, await request(peer)),
        accessCookie,
      );
      const body = {
        title: "Image proof",
        description: "",
        techStack: [],
        repoUrl: null,
        demoUrl: null,
        skills: [],
        status: "draft",
      };
      const { id: project } = await (
        await http("/me/projects", { cookie: a, body })
      ).json();
      const { id: peerProject } = await (
        await http("/me/projects", { cookie: b, body })
      ).json();
      const path = "/me/projects/" + project + "/uploads";
      const bytes = await sharp({
        create: { width: 12, height: 12, channels: 3, background: "red" },
      })
        .png()
        .toBuffer();
      const input = { mimeType: "image/png", byteSize: bytes.length };
      async function reserve() {
        const response = await http(path, { cookie: a, body: input });
        expect(response.status).toBe(201);
        return response.json();
      }
      const pending = await reserve();
      const complete = path + "/" + pending.id + "/complete";
      expect((await http(complete, { cookie: b })).status).toBe(404);
      expect(
        (
          await http(
            "/me/projects/" +
              peerProject +
              "/uploads/" +
              pending.id +
              "/complete",
            { cookie: b },
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await fetch(pending.url, {
            method: "PUT",
            headers: { "content-type": input.mimeType },
            body: bytes,
          })
        ).ok,
      ).toBe(true);
      const saved = await http(complete, { cookie: a });
      expect(saved.status).toBe(201);
      const { url } = await saved.json();
      const before = Buffer.from(await (await fetch(url)).arrayBuffer());
      expect((await sharp(before).metadata()).format).toBe("webp");
      const replacement = Buffer.alloc(bytes.length, 0);
      await fetch(pending.url, {
        method: "PUT",
        headers: { "content-type": input.mimeType },
        body: replacement,
      });
      const repeated = await http(complete, { cookie: a });
      expect(repeated.status).toBe(201);
      const repeatedUrl = (await repeated.json()).url;
      expect(
        Buffer.from(await (await fetch(repeatedUrl)).arrayBuffer()),
      ).toEqual(before);

      const stale = await reserve();
      await db.query(
        "UPDATE public.project_uploads SET expires_at = now() - interval '1 second' WHERE id = $1",
        [stale.id],
      );
      expect(
        (await http(path + "/" + stale.id + "/complete", { cookie: a })).status,
      ).toBe(410);

      const forged = await reserve();
      expect(
        (
          await fetch(forged.url, {
            method: "PUT",
            headers: { "content-type": input.mimeType },
            body: replacement,
          })
        ).ok,
      ).toBe(true);
      expect(
        (await http(path + "/" + forged.id + "/complete", { cookie: a }))
          .status,
      ).toBe(400);
    },
    20000,
  );

  test("onboards recruiters, enforces fresh approval, audits administration, and delivers emails", async () => {
    const adminMail = app.get(AdminMailService);
    const send = vi
      .spyOn(app.get(MailService), "sendAdministrativeEmail")
      .mockResolvedValue(undefined);
    const connection = new Redis(
      process.env.REDIS_URL ?? "redis://127.0.0.1:6380",
      { maxRetriesPerRequest: null },
    );
    const worker = new Worker(queueName, (job) => adminMail.deliver(job.data), {
      connection,
    });
    const dispatchQueue = new Queue(queueName, { connection });
    try {
      const adminEmail = address("scoutly-admin.example");
      await db.query(
        "INSERT INTO public.users (email, role) VALUES ($1, 'platform_admin')",
        [adminEmail],
      );
      const login = async (email, intent) => {
        const response = await verify(email, await request(email, intent));
        expect(response.status).toBe(204);
        return cookieFrom(response, accessCookie);
      };
      const platform = await login(adminEmail, "login");
      const domain = "company-" + randomBytes(5).toString("hex") + ".example";
      const a = await login(address(domain), "recruiter");
      const b = await login(address(domain), "recruiter");
      const outsider = await login(address("different.example"), "recruiter");
      const get = (path, cookie) => http(path, { method: "GET", cookie });
      const put = (path, cookie, body) =>
        http(path, { method: "PUT", cookie, body });
      const post = (path, cookie, body) =>
        http(path, { method: "POST", cookie, body });
      const student = "/recruiter/students/visible-b";
      expect((await get(student, a)).status).toBe(403);
      expect((await get("/admin/recruiters", a)).status).toBe(403);
      expect((await get("/admin/recruiters", platform)).status).toBe(200);
      const onboarding = "/recruiter/onboarding";
      expect(await (await get(onboarding, a)).json()).toMatchObject({
        approvalStatus: "pending",
        submitted: false,
      });
      expect(
        (
          await put(onboarding, a, {
            name: "Bad",
            website: "javascript:alert(1)",
            hiringFor: "Developer",
          })
        ).status,
      ).toBe(400);

      const company = {
        name: "Engineering company",
        website: "https://example.test",
        hiringFor: "Backend engineers",
      };
      const saved = await put(onboarding, a, company);
      expect(saved.status).toBe(200);
      const aDetails = await saved.json();
      expect(aDetails).toMatchObject({
        approvalStatus: "pending",
        submitted: true,
        organization: company,
      });
      const { id: orgId } = aDetails.organization;
      expect(
        (await put(onboarding, outsider, { joinOrganizationId: orgId })).status,
      ).toBe(404);
      expect(await (await get(onboarding, b)).json()).toMatchObject({
        joinableOrganization: { id: orgId },
      });
      expect(
        (await put(onboarding, b, { joinOrganizationId: orgId })).status,
      ).toBe(200);
      expect(
        (await put(onboarding, b, { ...company, name: "Changed by member" }))
          .status,
      ).toBe(403);

      const queue = await (await get("/admin/recruiters", platform)).json();
      const candidates = queue.filter((item) =>
        item.user.email.endsWith("@" + domain),
      );
      expect(candidates).toHaveLength(2);
      const da = (
        await db.query(
          "SELECT r.id FROM public.recruiters r JOIN public.users u ON u.id=r.user_id WHERE u.email=$1",
          [candidates[0].user.email],
        )
      ).rows[0].id;
      const dbb = candidates[1].id;
      const aId = (
        await db.query(
          "SELECT id FROM public.recruiters WHERE organization_id=$1 AND user_id=(SELECT owner_user_id FROM public.organizations WHERE id=$1)",
          [orgId],
        )
      ).rows[0].id;
      const bId = da === aId ? dbb : da;
      const review = (id, decision, reason) =>
        post("/admin/recruiters/" + id + "/review", platform, {
          decision,
          reason,
        });
      expect((await review(aId, "approved", "")).status).toBe(400);
      expect(
        (await review(bId, "rejected", "Add more hiring detail.")).status,
      ).toBe(201);
      expect(await (await get(onboarding, b)).json()).toMatchObject({
        approvalStatus: "rejected",
        reviewReason: "Add more hiring detail.",
      });
      expect((await get(student, b)).status).toBe(403);
      expect(
        (await put(onboarding, b, { joinOrganizationId: orgId })).status,
      ).toBe(200);
      expect(await (await get(onboarding, b)).json()).toMatchObject({
        approvalStatus: "pending",
        reviewReason: null,
      });

      expect(
        (await review(aId, "approved", "Company profile confirmed.")).status,
      ).toBe(201);
      expect(
        (await review(aId, "rejected", "Conflicting review.")).status,
      ).toBe(409);
      const studentResult = await get(student, a);
      expect(studentResult.status).toBe(200);
      expect(await studentResult.json()).toMatchObject({ handle: "visible-b" });
      expect((await get("/recruiter/students/hidden", a)).status).toBe(404);
      expect((await put(onboarding, a, company)).status).toBe(409);

      const emailDomain =
        "campus-" + randomBytes(5).toString("hex") + ".example";
      const college = {
        name: "Example College",
        slug: emailDomain.split(".")[0],
        emailDomains: [emailDomain],
      };
      const created = await post("/admin/colleges", platform, college);
      expect(created.status).toBe(201);
      const { id: collegeId } = await created.json();
      expect(
        (
          await post("/admin/colleges", platform, {
            ...college,
            slug: college.slug + "-copy",
          })
        ).status,
      ).toBe(409);
      const invitePath = "/admin/colleges/" + collegeId + "/invitations";
      expect(
        (
          await post(invitePath, platform, {
            email: address("different.example"),
          })
        ).status,
      ).toBe(400);
      const invitedEmail = address("engineering." + emailDomain);
      const invited = await post(invitePath, platform, { email: invitedEmail });
      expect(invited.status).toBe(201);
      expect(
        (await post(invitePath, platform, { email: invitedEmail })).status,
      ).toBe(409);
      const collegeAdmin = await login(invitedEmail, "login");
      expect(await (await get("me", collegeAdmin)).json()).toMatchObject({
        role: "college_admin",
      });
      expect((await get("/admin/users", collegeAdmin)).status).toBe(403);

      const ownerUser = (
        await db.query("SELECT user_id FROM public.recruiters WHERE id=$1", [
          aId,
        ])
      ).rows[0].user_id;
      const suspendPath = "/admin/users/" + ownerUser + "/suspend";
      expect((await post(suspendPath, platform)).status).toBe(201);
      expect((await get(student, a)).status).toBe(401);
      expect((await post(suspendPath, platform)).status).toBe(201);
      const audit = await db.query(
        "SELECT action FROM public.audit_logs a JOIN public.users u ON u.id=a.actor_user_id WHERE u.email=$1 ORDER BY a.action",
        [adminEmail],
      );
      expect(audit.rows.map(({ action }) => action)).toEqual([
        "college_admin_invited",
        "college_created",
        "recruiter_approved",
        "recruiter_rejected",
        "user_suspended",
      ]);
      const committedNotices = await db.query(
        `
        SELECT m.id FROM public.admin_mail_outbox m
        JOIN public.audit_logs a ON a.id=m.id
        JOIN public.users u ON u.id=a.actor_user_id
        WHERE u.email=$1 AND m.processed_at IS NULL AND m.dead_at IS NULL
      `,
        [adminEmail],
      );
      expect(committedNotices.rows).toHaveLength(3);
      expect(send).not.toHaveBeenCalled();
      await adminMail.dispatch(dispatchQueue);
      for (
        let attempt = 0;
        attempt < 90 && send.mock.calls.length < 3;
        attempt++
      )
        await delay(75);
      expect(send.mock.calls.map((args) => args[1]).sort()).toEqual([
        "You were invited to administer a college",
        "Your recruiter account was approved",
        "Your recruiter application was reviewed",
      ]);
      await vi.waitFor(async () => {
        const settled = await db.query(
          "SELECT count(*)::int AS count FROM public.admin_mail_outbox WHERE id = ANY($1::uuid[]) AND processed_at IS NOT NULL",
          [committedNotices.rows.map(({ id }) => id)],
        );
        expect(settled.rows[0].count).toBe(3);
      });
      await Promise.all(
        committedNotices.rows.map(({ id }) =>
          adminMail.deliver({ auditId: id }),
        ),
      );
      await adminMail.dispatch(dispatchQueue);
      expect(send).toHaveBeenCalledTimes(3);
      expect(send.mock.calls.map((args) => args[4]).sort()).toEqual(
        committedNotices.rows.map(({ id }) => id).sort(),
      );
    } finally {
      await worker.close();
      await dispatchQueue.close();
      connection.disconnect();
    }
  }, 25000);

  test("discovery searches indexed evidence, applies combined filters, paginates, and audits detail views", async () => {
    const email = address("discovery-company.example");
    const login = await verify(email, await request(email, "recruiter"));
    const cookie = cookieFrom(login, accessCookie);
    const search = (params = "", activeCookie = cookie) =>
      http("/discovery/students" + params, {
        method: "GET",
        cookie: activeCookie,
      });
    expect((await search()).status).toBe(403);
    expect((await search("", "")).status).toBe(401);
    await db.query(
      "UPDATE public.recruiters SET approval_status='approved' WHERE user_id=(SELECT id FROM public.users WHERE email=$1)",
      [email],
    );

    const profile = (
      await db.query(
        "SELECT id,college_id FROM public.student_profiles WHERE handle='visible-b'",
      )
    ).rows[0];
    await db.query(
      "UPDATE public.student_profiles SET department='Engineering',graduation_year=2028,headline='Robotics research',bio='Ocean mapping' WHERE id=$1",
      [profile.id],
    );
    const activeProject = (
      await db.query(
        "UPDATE public.projects SET title='Spectrometer',description='Calibrating a telescope for field measurements.' WHERE profile_id=$1 AND status='published' RETURNING id",
        [profile.id],
      )
    ).rows[0];
    const linked = (
      await db.query(
        "INSERT INTO public.skills (name,slug) VALUES ('Cartography','cartography') RETURNING id",
      )
    ).rows[0];
    await db.query(
      "INSERT INTO public.project_skills (project_id,skill_id,college_id) VALUES ($1,$2,$3)",
      [activeProject.id, linked.id, profile.college_id],
    );
    await db.query(
      "INSERT INTO public.projects (profile_id,college_id,title,status) VALUES ($1,$2,'Secretzebra','draft')",
      [profile.id, profile.college_id],
    );
    const read = async (params) => {
      const response = await search(params);
      expect(response.status).toBe(200);
      return response.json();
    };

    const combined = new URLSearchParams({
      q: "telescope",
      skillMode: "all",
      graduationYear: "2028",
      department: "engineering",
      college: profile.college_id,
      hasProjects: "true",
    });
    combined.append("skills", "TypeScript");
    combined.append("skills", "Cartography");
    const matched = await read("?" + combined);
    expect(matched.items).toHaveLength(1);
    expect(matched.items[0]).toMatchObject({
      handle: "visible-b",
      skills: ["Cartography", "TypeScript"],
      projects: [{ title: "Spectrometer" }],
    });
    expect(Object.keys(matched.items[0])).not.toContain("bio");
    expect(
      (await read("?q=robtoics")).items.map(({ handle }) => handle),
    ).toContain("visible-b");
    expect(
      (await read("?q=robotics+telescope")).items.map(({ handle }) => handle),
    ).toContain("visible-b");
    expect((await read("?q=secretzebra")).items).toEqual([]);
    expect(
      (await read("?skills=cartography&skills=missing&skillMode=all")).items,
    ).toEqual([]);
    expect(
      (
        await read("?skills=cartography&skills=missing&skillMode=any")
      ).items.map(({ handle }) => handle),
    ).toEqual(["visible-b"]);
    expect(
      (
        await read("?hasProjects=false&college=" + profile.college_id)
      ).items.map(({ handle }) => handle),
    ).not.toContain("visible-b");

    const first = await read("?limit=1");
    expect(first.nextCursor).toBeTruthy();
    const second = await read("?limit=1&cursor=" + first.nextCursor);
    expect(first.items[0].handle).not.toBe(second.items[0].handle);
    expect([first.items[0].handle, second.items[0].handle]).not.toContain(
      "hidden",
    );
    expect((await search("?q=changed&cursor=" + first.nextCursor)).status).toBe(
      400,
    );
    const detail = await http("/recruiter/students/visible-b", {
      method: "GET",
      cookie,
    });
    expect(detail.status).toBe(200);
    const audit = await db.query(
      "SELECT 1 FROM public.audit_logs a JOIN public.users u ON u.id=a.actor_user_id WHERE u.email=$1 AND a.action='view' AND a.resource_id=$2",
      [email, profile.id],
    );
    expect(audit.rowCount).toBe(1);

    await db.query(
      "UPDATE public.student_profiles SET visibility='hidden' WHERE id=$1",
      [profile.id],
    );
    expect((await read("?q=cartography")).items).toEqual([]);
    await db.query(
      "UPDATE public.student_profiles SET visibility='recruiters_only' WHERE id=$1",
      [profile.id],
    );
  }, 20000);

  test("opted-in scope gates both discovery and detail and the limiter returns Retry-After", async () => {
    const email = address("scope-company.example");
    const login = await verify(email, await request(email, "recruiter"));
    const cookie = cookieFrom(login, accessCookie);
    await db.query(
      "UPDATE public.recruiters SET approval_status='approved' WHERE user_id=(SELECT id FROM public.users WHERE email=$1)",
      [email],
    );
    const college = (
      await db.query(
        "SELECT college_id FROM public.student_profiles WHERE handle='visible-b'",
      )
    ).rows[0].college_id;

    vi.stubEnv("DATABASE_URL", getDatabaseUrls().runtimeUrl);
    vi.stubEnv("AUTH_SECRET", authSecret);
    vi.stubEnv("AUTH_ORIGIN", origin);
    vi.stubEnv("RECRUITER_SCOPE", "opted_in");
    vi.stubEnv("DISCOVERY_REQUESTS_PER_MINUTE", "2");
    let scoped;
    try {
      scoped = await NestFactory.create(AppModule, {
        logger: false,
        abortOnError: false,
      });
      await scoped.listen(0, "127.0.0.1");
    } finally {
      vi.unstubAllEnvs();
    }
    try {
      const url = await scoped.getUrl();
      const read = (path) => fetch(url + path, { headers: { cookie } });
      expect(await (await read("/discovery/colleges")).json()).toEqual([]);
      expect(await (await read("/discovery/students")).json()).toEqual({
        items: [],
        nextCursor: null,
      });
      expect((await read("/recruiter/students/visible-b")).status).toBe(404);

      const admin = address("discovery-admin.example");
      await db.query(
        "INSERT INTO public.users (email,role) VALUES ($1,'platform_admin')",
        [admin],
      );
      const adminLogin = await verify(admin, await request(admin, "login"));
      const adminCookie = cookieFrom(adminLogin, accessCookie);
      const toggle = (optedIn, actor) =>
        http("/admin/colleges/" + college + "/discovery", {
          cookie: actor,
          body: { optedIn },
        });
      expect((await toggle(true, cookie)).status).toBe(403);
      expect((await toggle(true, adminCookie)).status).toBe(201);
      expect((await read("/recruiter/students/visible-b")).status).toBe(200);
      expect((await read("/recruiter/students/visible-a")).status).toBe(404);
      expect(
        (await (await read("/discovery/students")).json()).items.map(
          ({ handle }) => handle,
        ),
      ).toEqual(["visible-b"]);
      const limited = await read("/discovery/students");
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
      expect((await toggle(false, adminCookie)).status).toBe(201);
      expect((await read("/recruiter/students/visible-b")).status).toBe(404);
      const marks = await db.query(
        "SELECT action FROM public.audit_logs WHERE resource_id=$1 AND action LIKE 'college_discovery_%'",
        [college],
      );
      expect(marks.rows.map(({ action }) => action).sort()).toEqual([
        "college_discovery_disabled",
        "college_discovery_enabled",
      ]);
    } finally {
      await scoped.close();
    }
  }, 25000);

  test("discovery serves searches under 500 ms at p95 on 5,000 seeded profiles", async () => {
    const email = address("performance-company.example");
    const login = await verify(email, await request(email, "recruiter"));
    const cookie = cookieFrom(login, accessCookie);
    await db.query(
      "UPDATE public.recruiters SET approval_status='approved' WHERE user_id=(SELECT id FROM public.users WHERE email=$1)",
      [email],
    );
    await db.query(`
      WITH campus AS (SELECT id FROM public.colleges WHERE slug='nit-silchar'),
      fixtures AS MATERIALIZED (
        SELECT gen_random_uuid() id, n, campus.id college_id FROM generate_series(1,5000) n CROSS JOIN campus
      ), users AS (
        INSERT INTO public.users (id,email,role,college_id)
        SELECT id,'benchmark-'||n||'@nits.ac.in','student'::public."AccountRole",college_id FROM fixtures RETURNING id
      )
      INSERT INTO public.student_profiles (user_id,college_id,handle,headline,bio,department,graduation_year,visibility)
      SELECT f.id,f.college_id,'benchmark-'||f.n,
        CASE WHEN f.n % 2 = 0 THEN 'Geometry engineering research' ELSE 'Database reliability engineering' END,
        'Student portfolio for field studies','Engineering',2028,'public'::public."ProfileVisibility"
      FROM fixtures f JOIN users u ON u.id=f.id;
      ANALYZE public.colleges;
      ANALYZE public.recruiters;
      ANALYZE public.discovery_profiles;
    `);
    const searches = [
      "?q=geometry",
      "?q=geomtry",
      "?q=reliability&graduationYear=2028&department=engineering",
      "?hasProjects=false&limit=20",
    ];
    async function search(params) {
      const response = await http("/discovery/students" + params, {
        method: "GET",
        cookie,
      });
      expect(response.status).toBe(200);
      expect((await response.json()).items.length).toBeGreaterThan(0);
    }
    const samples = new Map(searches.map((query) => [query, []]));
    for (let round = 0; round < 10; round++) {
      for (const params of searches) {
        const start = performance.now();
        await search(params);
        if (round >= 2) samples.get(params).push(performance.now() - start);
      }
    }
    const elapsed = [...samples.values()].flat();
    const timings = percentiles(elapsed);
    console.info(
      "Discovery benchmark (5,000 profiles, 8 warm-ups, 32 HTTP samples, ms)",
      displayTimings(timings),
    );
    for (const [query, times] of samples)
      console.info(query, displayTimings(percentiles(times)));
    expect(timings.p95).toBeLessThan(500);
  }, 120000);

  test("matching ranks current canonical evidence with tenant scope, blind IDs, and versioned retry safety", async () => {
    const token = randomBytes(6).toString("hex");
    const campusDomain = "match-" + token + ".example";
    const {
      rows: [campus],
    } = await db.query(
      "INSERT INTO public.colleges (name, slug, email_domains) VALUES ($1,$2,$3) RETURNING id",
      ["Matching Test College", "match-" + token, [campusDomain]],
    );
    async function login(domain, intent) {
      const email = address(domain);
      const response = await verify(email, await request(email, intent));
      expect(response.status).toBe(204);
      const {
        rows: [person],
      } = await db.query(
        "SELECT id, college_id FROM public.users WHERE email = $1",
        [email],
      );
      return { ...person, cookie: cookieFrom(response, accessCookie) };
    }

    const owner = await login("example.test", "recruiter");
    const other = await login("example.test", "recruiter");
    const unapproved = await login("example.test", "recruiter");
    const proven = await login("nits.ac.in");
    const localClaim = await login("nits.ac.in");
    const crossClaim = await login(campusDomain);
    const hidden = await login("nits.ac.in");
    const incomplete = await login("nits.ac.in");
    await db.query(
      "UPDATE public.recruiters SET approval_status = 'approved' WHERE user_id IN ($1,$2)",
      [owner.id, other.id],
    );
    await db.query(
      "UPDATE public.colleges SET recruiter_discovery_opt_in = true WHERE id = $1",
      [proven.college_id],
    );

    const get = (path, person) =>
      http(path, { method: "GET", cookie: person.cookie });
    const write = (path, person, body, method = "POST") =>
      http(path, { method, body, cookie: person.cookie });
    const briefBody = {
      title: "Distributed systems internship",
      type: "internship",
      blindFirst: true,
      payIsZero: true,
      responseDeadlineDays: 7,
      eligibleGraduationYears: [2102],
      eligibleDepartments: ["Distributed Systems"],
      requirements: [
        {
          skill: "TypeScript",
          kind: "must",
          proofExpected: "A working HTTP service",
        },
        { skill: "Go", kind: "nice", proofExpected: "A Go client" },
        {
          skill: "Kubernetes",
          kind: "nice",
          proofExpected: "A deployable service",
        },
      ],
    };
    async function profile(
      person,
      label,
      skills,
      visibility = "public",
      graduationYear = 2102,
    ) {
      const handle = label + "-" + token;
      const saved = await write(
        "/me/profile",
        person,
        {
          handle,
          headline: "Systems student",
          bio: "",
          department: "Distributed Systems",
          graduationYear,
          visibility,
          skills,
        },
        "PUT",
      );
      expect(saved.status).toBe(200);
      const {
        rows: [row],
      } = await db.query(
        "SELECT id FROM public.student_profiles WHERE user_id = $1",
        [person.id],
      );
      return { ...person, handle, profileId: row.id };
    }
    const a = await profile(proven, "match-proven", []);
    const b = await profile(localClaim, "match-local", ["TS"]);
    const c = await profile(crossClaim, "match-cross", ["TypeScript"]);
    const d = await profile(hidden, "match-hidden", ["TS"], "hidden");
    const partial = await profile(
      incomplete,
      "match-incomplete",
      [],
      "public",
      null,
    );
    const project = {
      title: "HTTP service",
      description: "",
      techStack: [],
      repoUrl: "https://example.test/proof",
      demoUrl: null,
      status: "published",
      skills: ["TS"],
    };
    expect(
      (
        await write("/me/projects", a, {
          ...project,
          skills: Array.from(
            { length: 13 },
            (_, index) => "Project Skill " + index,
          ),
        })
      ).status,
    ).toBe(400);
    const saved = await write("/me/projects", a, project);
    expect(saved.status).toBe(200);
    const explicit = await saved.json();
    expect(explicit.skills).toEqual(["TypeScript"]);

    const ownerAccount = "fixture-owner";
    await db.query(
      `
      INSERT INTO public.import_connections(user_id,college_id,provider,external_account_id,github_login)
      VALUES ($1,$2,'github','1234',$3)
    `,
      [a.id, a.college_id, ownerAccount],
    );
    const imported = [];
    for (const [repo, fork, archived] of [
      ["good", false, false],
      ["fork", true, false],
      ["archived", false, true],
    ]) {
      const repoUrl = "https://github.com/" + ownerAccount + "/" + repo;
      const {
        rows: [record],
      } = await db.query(
        `
        INSERT INTO public.projects(profile_id,college_id,title,status,source,github_repo_id,github_owner,github_metadata)
        VALUES ($1,$2,$3,'published','github',$3,$4,$5) RETURNING id
      `,
        [
          a.profileId,
          a.college_id,
          repo,
          ownerAccount,
          {
            ownerId: "1234",
            fork,
            archived,
            verifiedLanguages: ["Go"],
            verifiedRepoUrl: repoUrl,
            suggestedSkills: ["Kubernetes"],
            topics: ["Kubernetes"],
          },
        ],
      );
      imported.push({ ...record, repoUrl });
    }

    const root = "/recruiter/openings";
    expect(
      (
        await write(root, owner, {
          ...briefBody,
          requirements: [
            ...briefBody.requirements,
            { skill: "TS", kind: "nice" },
          ],
        })
      ).status,
    ).toBe(400);
    const created = await write(root, owner, briefBody);
    expect(created.status).toBe(201);
    const opening = await created.json();
    const recruiterPath = root + "/" + opening.id;
    const matchPath = "/openings/" + opening.id + "/match";
    const rankPath = recruiterPath + "/matches";
    expect((await write(recruiterPath + "/publish", owner)).status).toBe(200);
    expect((await get(rankPath, other)).status).toBe(404);
    expect((await get(rankPath, unapproved)).status).toBe(403);
    expect(await (await get(matchPath, partial)).json()).toMatchObject({
      state: "complete_profile",
      score: null,
    });
    expect(await (await get(matchPath, a)).json()).toMatchObject({
      state: "pending",
      score: null,
    });

    const initial = app.get(MatchingService);
    const services = [
      app.get(DatabaseService),
      app.get(OpeningsService),
      app.get(ProfilesService),
    ];
    function matchingUnder(env) {
      for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
      try {
        return new MatchingService(...services);
      } finally {
        vi.unstubAllEnvs();
      }
    }
    const scoped = matchingUnder({ RECRUITER_SCOPE: "opted_in" });
    const changed = matchingUnder({ MATCH_CLAIMED_WEIGHT: "0.6" });
    const current = new Map([
      [initial.version, initial],
      [changed.version, changed],
    ]);
    const matchQueueName = "matching-test-" + token;
    const connection = { ...redis.options, maxRetriesPerRequest: null };
    const queue = new Queue(matchQueueName, { connection });
    const events = new QueueEvents(matchQueueName, { connection });
    const worker = new Worker(
      matchQueueName,
      (job) => current.get(job.data.version)?.sweep(job.data.version),
      {
        connection,
      },
    );
    await events.waitUntilReady();
    async function sweep(version = initial.version) {
      const job = await queue.add(
        "matching.sweep",
        { version },
        { attempts: 3, backoff: 50 },
      );
      await job.waitUntilFinished(events, 10000);
    }
    try {
      await initial.activateVersion();
      await sweep();
      const aScore = await (await get(matchPath, a)).json();
      expect(aScore).toMatchObject({
        score: 100,
        mustCoverage: 100,
        state: "scored",
        scoreVersion: initial.version,
      });
      const bySkill = Object.fromEntries(
        aScore.breakdown.map((item) => [item.skill, item]),
      );
      expect(bySkill.TypeScript).toMatchObject({
        status: "proven",
        evidence: [{ projectId: explicit.id, links: [project.repoUrl] }],
      });
      expect(bySkill.Go).toMatchObject({
        status: "proven",
        evidence: [{ projectId: imported[0].id, links: [imported[0].repoUrl] }],
      });
      expect(bySkill.Kubernetes).toMatchObject({ status: "gap", evidence: [] });
      expect(await (await get(matchPath, b)).json()).toMatchObject({
        score: 40,
        state: "scored",
      });
      expect(await (await get(matchPath, d)).json()).toMatchObject({
        score: 40,
        state: "scored",
      });
      const list = await (await get("/matches/openings", a)).json();
      expect(list[0]).toEqual({
        openingId: opening.id,
        score: 100,
        state: "scored",
      });
      expect(
        await (await get(rankPath + "?limit=0", owner)).json(),
      ).toMatchObject({ statusCode: 400 });

      const page = await (await get(rankPath + "?limit=1", owner)).json();
      expect(page).toMatchObject({
        blindFirst: true,
        items: [{ handle: null, college: null, score: 100 }],
      });
      expect(page.items[0].id).not.toBe(a.profileId);
      const tiePage = await (
        await get(
          rankPath + "?limit=1&cursor=" + encodeURIComponent(page.nextCursor),
          owner,
        )
      ).json();
      const lastPage = await (
        await get(
          rankPath +
            "?limit=1&cursor=" +
            encodeURIComponent(tiePage.nextCursor),
          owner,
        )
      ).json();
      expect([tiePage.items[0].score, lastPage.items[0].score]).toEqual([
        40, 40,
      ]);
      expect(tiePage.items[0].id < lastPage.items[0].id).toBe(true);
      expect(lastPage.nextCursor).toBeNull();

      const recruiter = {
        role: "recruiter",
        userId: owner.id,
        collegeId: null,
      };
      const scopedPage = await services[0].withRequestTransaction(
        recruiter,
        (tx) => scoped.ranking(tx, owner.id, opening.id, { limit: 20 }),
      );
      expect(scopedPage.items).toHaveLength(2);
      await db.query(
        "UPDATE public.colleges SET recruiter_discovery_opt_in = true WHERE id = $1",
        [campus.id],
      );
      const optedIn = await services[0].withRequestTransaction(
        recruiter,
        (tx) => scoped.ranking(tx, owner.id, opening.id, { limit: 20 }),
      );
      expect(optedIn.items).toHaveLength(3);

      const studentContext = {
        role: "student",
        userId: a.id,
        collegeId: a.college_id,
      };
      const read = () =>
        services[0].withRequestTransaction(studentContext, (tx) =>
          tx.matchResult.findMany({
            where: { openingId: opening.id },
            select: { studentProfileId: true, score: true },
          }),
        );
      expect(await read()).toEqual([
        { studentProfileId: a.profileId, score: 10000 },
      ]);
      const duplicate = { openingId: opening.id, profileId: a.profileId };
      await initial.recompute(duplicate);
      expect(await read()).toEqual([
        { studentProfileId: a.profileId, score: 10000 },
      ]);

      expect(
        (
          await write(
            "/me/projects/" + explicit.id,
            a,
            { ...project, status: "draft" },
            "PUT",
          )
        ).status,
      ).toBe(200);
      expect(await read()).toEqual([]);
      expect(await (await get(matchPath, a)).json()).toMatchObject({
        state: "pending",
        breakdown: [],
      });
      await initial.recompute(duplicate);
      await sweep();
      expect(await (await get(matchPath, a)).json()).toMatchObject({
        score: 0,
        mustCoverage: 0,
      });
      expect((await (await get(rankPath, owner)).json()).items).toHaveLength(2);
      await db.query(
        "DELETE FROM public.import_connections WHERE user_id = $1 AND provider = 'github'",
        [a.id],
      );
      await sweep();
      const lost = await (await get(matchPath, a)).json();
      expect(lost.breakdown.find(({ skill }) => skill === "Go")).toMatchObject({
        status: "gap",
        evidence: [],
      });

      await changed.activateVersion();
      await sweep(changed.version);
      await sweep(initial.version);
      await initial.recompute({
        openingId: opening.id,
        profileId: b.profileId,
      });
      const revised = await services[0].withRequestTransaction(
        {
          role: "student",
          userId: b.id,
          collegeId: b.college_id,
        },
        (tx) => changed.studentMatch(tx, b.id, opening.id),
      );
      expect(revised).toMatchObject({
        score: 60,
        scoreVersion: changed.version,
      });
      expect(await (await get(matchPath, b)).json()).toMatchObject({
        state: "pending",
        score: null,
      });
      expect((await (await get(rankPath, owner)).json()).items).toEqual([]);
      await initial.activateVersion();
      await db.query(
        "UPDATE public.openings SET blind_first = false WHERE id = $1",
        [opening.id],
      );
      await sweep();
      const identified = await (await get(rankPath, owner)).json();
      expect(identified.blindFirst).toBe(false);
      expect(identified.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ handle: b.handle, score: 40 }),
          expect.objectContaining({
            handle: c.handle,
            college: "Matching Test College",
            score: 40,
          }),
        ]),
      );
      expect(identified.items.some(({ handle }) => handle === d.handle)).toBe(
        false,
      );
    } finally {
      await worker.close();
      await events.close();
      await queue.close();
    }
  }, 60000);

  test("opening briefs enforce publication, ownership, student eligibility, and row-level access", async () => {
    async function login(domain, intent) {
      const email = address(domain);
      const response = await verify(email, await request(email, intent));
      expect(response.status).toBe(204);
      const {
        rows: [identity],
      } = await db.query(
        "SELECT id, college_id FROM public.users WHERE email = $1",
        [email],
      );
      return { ...identity, cookie: cookieFrom(response, accessCookie) };
    }

    const owner = await login("example.test", "recruiter");
    const peer = await login("example.test", "recruiter");
    const pending = await login("example.test", "recruiter");
    const student = await login("nits.ac.in");
    const wrongYear = await login("nits.ac.in");
    const wrongDepartment = await login("nits.ac.in");
    const noProfile = await login("nits.ac.in");

    await db.query(
      `
      UPDATE public.recruiters
      SET approval_status = 'approved', organization_id = (SELECT organization_id FROM public.recruiters WHERE user_id = $1)
      WHERE user_id IN ($1, $2)
    `,
      [owner.id, peer.id],
    );
    for (const [person, department, graduationYear] of [
      [student, "Computer Science", 2028],
      [wrongYear, "Computer Science", 2029],
      [wrongDepartment, "Electrical Engineering", 2028],
    ]) {
      expect(
        (
          await http("/me/profile", {
            method: "PUT",
            cookie: person.cookie,
            body: {
              handle: "openings-" + randomBytes(6).toString("hex"),
              department,
              graduationYear,
              headline: "Engineering student",
              bio: "",
              visibility: "hidden",
              skills: [],
            },
          })
        ).status,
      ).toBe(200);
    }

    const recruiterPath = "/recruiter/openings";
    const open = (url, who, method = "GET", body) =>
      http(url, { cookie: who?.cookie, method, body });
    const brief = {
      title: "Developer tools internship",
      type: "internship",
      first30Days: "Ship a tested CLI",
      eligibleGraduationYears: [2028],
      eligibleDepartments: [" computer SCIENCE "],
    };
    const ready = {
      ...brief,
      payMin: 5000.25,
      payMax: 7500,
      payCurrency: "inr",
      payPeriod: "month",
      responseDeadlineDays: 7,
      closesAt: new Date(Date.now() + 86400000).toISOString(),
      blindFirst: true,
      requirements: [
        {
          skill: "CLI release automation",
          kind: "must",
          proofExpected: "A tested build script",
        },
      ],
    };
    expect((await open(recruiterPath, pending, "POST", brief)).status).toBe(
      403,
    );
    expect((await open(recruiterPath, student, "POST", brief)).status).toBe(
      403,
    );
    const organizationStatus = (status) =>
      db.query(
        "UPDATE public.organizations SET status = $1 WHERE id = (SELECT organization_id FROM public.recruiters WHERE user_id = $2)",
        [status, owner.id],
      );
    await organizationStatus("suspended");
    expect((await open(recruiterPath, owner, "POST", brief)).status).toBe(403);
    await organizationStatus("active");
    expect((await open("/openings", null)).status).toBe(401);
    const created = await open(recruiterPath, owner, "POST", brief);
    expect(created.status).toBe(201);
    const draft = await created.json();
    expect(draft).toMatchObject({
      status: "draft",
      eligibleDepartments: ["computer science"],
    });
    const own = recruiterPath + "/" + draft.id;
    const detail = "/openings/" + draft.id;
    expect((await open(own, owner)).status).toBe(200);
    expect((await open(detail, student)).status).toBe(404);
    expect(await (await open(recruiterPath, peer)).json()).toEqual([]);
    for (const [url, method, body] of [
      [own, "GET"],
      [own, "PUT", ready],
      [own, "DELETE"],
      [own + "/publish", "POST"],
    ]) {
      expect((await open(url, peer, method, body)).status).toBe(404);
    }

    const invalid = await open(own + "/publish", owner, "POST");
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).message).toMatch(
      /pay range.*response deadline.*must-have/,
    );
    const noProof = await open(own, owner, "PUT", {
      ...ready,
      requirements: [],
    });
    expect(noProof.status).toBe(200);
    expect((await open(own + "/publish", owner, "POST")).status).toBe(400);

    const runtime = new pg.Client({
      connectionString: getDatabaseUrls().runtimeUrl,
    });
    await runtime.connect();
    async function as(role, person, check, college = person?.college_id) {
      await runtime.query("BEGIN");
      try {
        await runtime.query(
          "SELECT set_config('app.user_id', $1, true), set_config('app.role', $2, true), set_config('app.college_id', $3, true)",
          [person?.id ?? "", role, college ?? ""],
        );
        await check();
      } finally {
        await runtime.query("ROLLBACK");
      }
    }
    const parent = () =>
      runtime.query("SELECT id FROM public.openings WHERE id = $1", [draft.id]);
    const children = () =>
      runtime.query(
        "SELECT kind, proof_expected FROM public.opening_requirements WHERE opening_id = $1",
        [draft.id],
      );
    try {
      await as("recruiter", owner, async () => {
        await expect(
          runtime.query(
            "UPDATE public.openings SET status = 'published' WHERE id = $1",
            [draft.id],
          ),
        ).rejects.toMatchObject({ code: "23514" });
      });
      expect((await open(own, owner, "PUT", ready)).status).toBe(200);
      await as("recruiter", peer, async () => {
        expect((await parent()).rowCount).toBe(0);
        expect((await children()).rowCount).toBe(0);
        expect(
          (
            await runtime.query(
              "UPDATE public.opening_requirements SET proof_expected = 'changed' WHERE opening_id = $1",
              [draft.id],
            )
          ).rowCount,
        ).toBe(0);
      });

      const published = await open(own + "/publish", owner, "POST");
      expect(published.status).toBe(200);
      expect(await published.json()).toMatchObject({
        status: "published",
        payMin: 5000.25,
        blindFirst: true,
        requirements: ready.requirements,
      });
      expect((await open(own, owner, "PUT", brief)).status).toBe(409);
      expect((await open(own, owner, "DELETE")).status).toBe(409);
      expect(await (await open("/openings", student)).json()).toEqual([
        expect.objectContaining({ id: draft.id }),
      ]);
      expect((await open(detail, student)).status).toBe(200);
      expect((await open(detail, noProfile)).status).toBe(200);
      expect(
        await (await open(detail + "/match", noProfile)).json(),
      ).toMatchObject({
        state: "complete_profile",
        score: null,
        breakdown: [],
      });
      for (const denied of [wrongYear, wrongDepartment]) {
        expect(await (await open("/openings", denied)).json()).toEqual([]);
        expect((await open(detail, denied)).status).toBe(404);
        await as("student", denied, async () => {
          expect((await parent()).rowCount).toBe(0);
          expect((await children()).rowCount).toBe(0);
        });
      }
      await as("student", student, async () => {
        expect((await parent()).rowCount).toBe(1);
        expect((await children()).rows).toEqual([
          { kind: "must", proof_expected: "A tested build script" },
        ]);
        expect(
          (
            await runtime.query(
              "UPDATE public.openings SET status = 'closed' WHERE id = $1",
              [draft.id],
            )
          ).rowCount,
        ).toBe(0);
        expect(
          (
            await runtime.query(
              "DELETE FROM public.opening_requirements WHERE opening_id = $1",
              [draft.id],
            )
          ).rowCount,
        ).toBe(0);
      });
      await as(
        "student",
        student,
        async () => {
          expect((await parent()).rowCount).toBe(0);
        },
        "10000000-0000-4000-8000-000000000000",
      );
      await as("", null, async () => {
        expect((await parent()).rowCount).toBe(0);
        expect((await children()).rowCount).toBe(0);
      });
      await db.query(
        "UPDATE public.openings SET closes_at = CURRENT_TIMESTAMP - interval '1 minute' WHERE id = $1",
        [draft.id],
      );
      expect((await open(detail, student)).status).toBe(404);
    } finally {
      await runtime.end();
    }

    expect((await open(own + "/pause", owner, "POST")).status).toBe(200);
    expect((await open(detail, student)).status).toBe(404);
    const unrestricted = {
      ...ready,
      eligibleGraduationYears: [],
      eligibleDepartments: [],
      closesAt: null,
      payIsZero: true,
      payMin: null,
      payMax: null,
      payCurrency: null,
      payPeriod: null,
    };
    expect((await open(own, owner, "PUT", unrestricted)).status).toBe(200);
    expect((await open(own + "/publish", owner, "POST")).status).toBe(200);
    expect((await open(detail, noProfile)).status).toBe(200);
    expect((await open(own + "/close", owner, "POST")).status).toBe(200);
    expect((await open(detail, student)).status).toBe(404);
    expect((await open(own + "/publish", owner, "POST")).status).toBe(409);
    const disposable = await (
      await open(recruiterPath, owner, "POST", ready)
    ).json();
    expect(
      (await open(recruiterPath + "/" + disposable.id, owner, "DELETE")).status,
    ).toBe(204);
    expect(
      (await open(recruiterPath + "/" + disposable.id, owner)).status,
    ).toBe(404);

    expect(
      (
        await db.query(
          "SELECT action FROM public.audit_logs WHERE resource_id = $1",
          [draft.id],
        )
      ).rows.map(({ action }) => action),
    ).toEqual(
      expect.arrayContaining([
        "opening_created",
        "opening_updated",
        "opening_published",
        "opening_paused",
        "opening_closed",
      ]),
    );
  }, 30000);

  registerApplicationTests({
    http,
    getDb: () => db,
    getRedis: () => redis,
    getApp: () => app,
    get: (path, person) => http(path, { method: "GET", cookie: person.cookie }),
    write: (path, person, body, method = "POST") =>
      http(path, { method, body, cookie: person.cookie }),
    async login(domain, intent, role, collegeId = null) {
      const email = address(domain);
      if (role)
        await db.query(
          "INSERT INTO public.users(email,role,college_id) VALUES ($1,$2,$3)",
          [email, role, collegeId],
        );
      const response = await verify(email, await request(email, intent));
      expect(response.status).toBe(204);
      const {
        rows: [person],
      } = await db.query(
        "SELECT id, email, college_id FROM public.users WHERE email = $1",
        [email],
      );
      return { ...person, cookie: cookieFrom(response, accessCookie) };
    },
  });
}
