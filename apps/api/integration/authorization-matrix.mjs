import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { expect, test, vi } from "vitest";

const require = createRequire(import.meta.url);
const { createOpenApiDocument } = require("../dist/openapi.js");
const { GitHubClient } = require("../dist/modules/github/github-client.js");

// Columns: anonymous, same-college peer, cross-college peer, pending recruiter,
// approved owner, blocked recruiter, suspended student, college admin, platform admin.
const student = (status) => [401, status, status, 403, 403, 403, 401, 403, 403];
const recruiter = (pending, owner, blocked = owner) => [
  401,
  403,
  403,
  pending,
  owner,
  blocked,
  403,
  403,
  403,
];
const member = (s, r = s) => [401, s, s, r, r, r, 401, 403, 403];
const signedIn = (status) => [
  401,
  status,
  status,
  status,
  status,
  status,
  401,
  status,
  status,
];
const admin = (status) => [401, 403, 403, 403, 403, 403, 403, 403, status];
const anyone = (status) => Array(9).fill(status);

export function registerAuthorizationMatrix({ fixture, login, http, getApp }) {
  test("every OpenAPI operation has an HTTP authorization expectation for each actor", async () => {
    const {
      db,
      student: target,
      peer,
      owner,
      other,
      pending,
      opening,
      project,
    } = await fixture();
    const classmate = await login("nits.ac.in");
    const suspended = await login("nits.ac.in");
    const collegeAdmin = await login(
      "nits.ac.in",
      "login",
      "college_admin",
      target.college_id,
    );
    const platformAdmin = await login(
      "example.test",
      "login",
      "platform_admin",
    );
    await db.query("UPDATE public.users SET status='suspended' WHERE id=$1", [
      suspended.id,
    ]);
    await db.query(
      "UPDATE public.student_profiles SET visibility='recruiters_only' WHERE user_id=$1",
      [target.id],
    );
    await db.query("INSERT INTO public.recruiter_blocks VALUES ($1,$2,$3)", [
      target.id,
      target.college_id,
      other.id,
    ]);
    const proofProject = await project(target);
    const brief = await opening(false);
    const absent = randomUUID();
    const absentHandle = "no-" + absent;
    const actors = [
      ["anonymous", undefined],
      ["other student", classmate],
      ["other college", peer],
      ["unapproved recruiter", pending],
      ["approved recruiter", owner],
      ["blocked recruiter", other],
      ["suspended user", suspended],
      ["college admin", collegeAdmin],
      ["platform admin", platformAdmin],
    ];
    const entries = {
      "GET /health": [anyone(200)],
      "POST /auth/request": [anyone(400)],
      "POST /auth/verify": [anyone(400)],
      "POST /auth/verify-for-data-rights": [anyone(400)],
      "POST /auth/refresh": [anyone(401)],
      "POST /auth/logout": [anyone(204)],
      "GET /auth/policies": [anyone(200)],
      "GET /auth/consent": [signedIn(200)],
      "PUT /auth/consent": [signedIn(400)],
      "GET /auth/me": [signedIn(200)],
      "PATCH /auth/department": [student(400)],
      "GET /me/profile": [student(200)],
      "PUT /me/profile": [student(400)],
      "GET /me/projects": [student(200)],
      "POST /me/projects": [student(400)],
      "GET /me/projects/{id}": [student(404), { id: proofProject.id }],
      "PUT /me/projects/{id}": [student(400), { id: proofProject.id }],
      "DELETE /me/projects/{id}": [student(404), { id: proofProject.id }],
      "GET /skills": [signedIn(200)],
      "GET /profiles/{handle}": [anyone(404), { handle: target.handle }],
      "POST /me/projects/{projectId}/uploads": [
        student(404),
        { projectId: proofProject.id },
        { mimeType: "image/png", byteSize: 10 },
      ],
      "POST /me/projects/{projectId}/uploads/{id}/complete": [
        student(404),
        { projectId: proofProject.id },
      ],
      "GET /me/github": [student(200)],
      "DELETE /me/github": [student(400)],
      "POST /me/github/connect": [student(201)],
      "POST /me/github/callback": [student(400)],
      "POST /me/github/imports": [student(400)],
      "GET /me/github/imports/{id}": [student(404), { id: "0" }],
      "GET /recruiter/onboarding": [recruiter(200, 200)],
      "PUT /recruiter/onboarding": [recruiter(400, 400)],
      "GET /recruiter/students/{handle}": [
        recruiter(403, 200, 404),
        { handle: target.handle },
      ],
      "GET /admin/recruiters": [admin(200)],
      "POST /admin/recruiters/{id}/review": [admin(400)],
      "GET /admin/colleges": [admin(200)],
      "POST /admin/colleges": [admin(400)],
      "POST /admin/colleges/{id}/discovery": [admin(400)],
      "POST /admin/colleges/{id}/invitations": [admin(400)],
      "GET /admin/users": [admin(200)],
      "POST /admin/users/{id}/suspend": [admin(404)],
      "GET /discovery/students": [recruiter(403, 200)],
      "GET /discovery/colleges": [recruiter(403, 200)],
      "GET /matches/openings": [student(200)],
      "GET /openings/{id}/match": [student(200), { id: brief.id }],
      "GET /recruiter/openings/{id}/matches": [
        recruiter(403, 200, 404),
        { id: brief.id },
      ],
      "GET /me/notifications": [member(200)],
      "GET /me/notifications/preferences": [member(200)],
      "PUT /me/notifications/preferences": [member(400)],
      "POST /me/notifications/{id}/read": [member(404)],
      "GET /openings/{id}/application-options": [
        student(200),
        { id: brief.id },
      ],
      "POST /openings/{id}/applications": [student(400), { id: brief.id }],
      "GET /me/applications": [student(200)],
      "POST /me/applications/{id}/withdraw": [student(404)],
      "GET /recruiter/openings/{id}/applications": [
        recruiter(403, 200, 404),
        { id: brief.id },
      ],
      "POST /recruiter/openings/{id}/applications/{applicationId}/review": [
        recruiter(400, 400),
        { id: brief.id },
      ],
      "GET /openings": [student(200)],
      "GET /openings/{id}": [student(200), { id: brief.id }],
      "GET /recruiter/openings": [recruiter(403, 200)],
      "POST /recruiter/openings": [recruiter(400, 400)],
      "GET /recruiter/openings/{id}": [
        recruiter(403, 200, 404),
        { id: brief.id },
      ],
      "PUT /recruiter/openings/{id}": [recruiter(400, 400), { id: brief.id }],
      "DELETE /recruiter/openings/{id}": [recruiter(403, 404)],
      "POST /recruiter/openings/{id}/{action}": [
        recruiter(403, 404),
        { action: "close" },
      ],
      "GET /me/contacts": [member(200)],
      "GET /me/contacts/preferences": [member(200)],
      "PUT /me/contacts/preferences": [member(400)],
      "GET /me/contacts/activity": [student(200)],
      "POST /me/contacts/student-outreach": [
        student(404),
        {},
        { openingId: absent, consent: true },
      ],
      "POST /me/contacts/recruiter-outreach": [
        recruiter(403, 404),
        {},
        { handle: absentHandle, consent: true },
      ],
      "POST /me/contacts/{id}/decision": [
        member(404),
        {},
        { action: "decline" },
      ],
      "PUT /me/contacts/{id}/consent": [member(404), {}, { consent: true }],
      "POST /me/contacts/{id}/reveal": [member(404)],
      "GET /me/contacts/saved-students": [recruiter(403, 200)],
      "PUT /me/contacts/saved-students/{handle}": [
        recruiter(403, 404),
        { handle: absentHandle },
      ],
      "DELETE /me/contacts/saved-students/{handle}": [
        recruiter(403, 404),
        { handle: absentHandle },
      ],
      "GET /me/privacy/export": [signedIn(200)],
      "POST /me/privacy/deletion": [signedIn(400)],
      "POST /me/safety/blocks/{contactId}": [student(404)],
      "POST /me/safety/reports": [signedIn(400)],
      "GET /admin/moderation": [admin(200)],
      "PATCH /admin/moderation/{id}": [admin(404), {}, { status: "dismissed" }],
    };
    const verbs = new Set([
      "get",
      "post",
      "put",
      "patch",
      "delete",
      "head",
      "options",
      "trace",
    ]);
    const observed = Object.entries(
      createOpenApiDocument(getApp()).paths,
    ).flatMap(([path, methods]) =>
      Object.keys(methods)
        .filter((method) => verbs.has(method))
        .map((method) => method.toUpperCase() + " " + path),
    );
    expect(Object.keys(entries).sort()).toEqual(observed.sort());
    const paging = new Set([
      "/me/contacts",
      "/me/contacts/activity",
      "/me/contacts/saved-students",
      "/me/notifications",
      "/me/applications",
      "/admin/moderation",
      "/admin/recruiters",
      "/admin/colleges",
      "/discovery/colleges",
      "/me/privacy/export",
      "/openings",
      "/recruiter/openings",
      "/matches/openings",
      "/me/projects",
      "/recruiter/openings/{id}/applications",
    ]);
    const failures = [];
    for (const operation of observed) {
      const [statuses, params = {}, body = {}] = entries[operation];
      expect(statuses).toHaveLength(actors.length);
      const [method, template] = operation.split(" ");
      const path = template.replace(/\{(\w+)\}/g, (_match, key) =>
        encodeURIComponent(params[key] ?? absent),
      );
      const check = async ([label, person], i) => {
        const response = await http(
          path + (method === "GET" && paging.has(template) ? "?limit=1" : ""),
          {
            method,
            cookie: person?.cookie,
            body: ["GET", "HEAD"].includes(method) ? undefined : body,
          },
        );
        await response.arrayBuffer();
        if (response.status !== statuses[i])
          failures.push([operation, label, response.status, statuses[i]]);
      };
      const oauth =
        operation === "POST /me/github/connect"
          ? vi
              .spyOn(getApp().get(GitHubClient), "authorizationUrl")
              .mockReturnValue("https://github.com/login/oauth/authorize")
          : undefined;
      try {
        if (operation === "GET /me/privacy/export") {
          // Compare authorization independently of competing export transactions.
          for (const [i, actor] of actors.entries()) await check(actor, i);
        } else {
          await Promise.all(actors.map(check));
        }
      } finally {
        oauth?.mockRestore();
      }
    }
    expect(failures).toEqual([]);
  }, 60000);
}
