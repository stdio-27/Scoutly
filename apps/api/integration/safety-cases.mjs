import { createRequire } from "node:module";
import { expect, test } from "vitest";

const require = createRequire(import.meta.url);
const { DatabaseService } = require("../dist/database/database.service.js");

export function registerSafetyTests({
  fixture,
  login,
  getApp,
  get,
  write,
  review,
  roster,
  proof,
  form,
  studentPath,
}) {
  test("blocking a recruiter closes access across discovery, saved students, openings, applications and reveal", async () => {
    const ctx = await fixture();
    const { db, student, peer, owner } = ctx;
    const headline = "zebra" + ctx.tag;
    await db.query(
      "UPDATE public.student_profiles SET visibility='recruiters_only',headline=$1 WHERE user_id=$2",
      [headline, student.id],
    );
    const item = await ctx.project(student);
    const opening = await ctx.opening(false);
    const application = await (
      await write(
        studentPath(opening),
        student,
        form([proof(opening, item)], { contactConsent: true }),
      )
    ).json();
    expect(
      (
        await write(review(opening, application.id), owner, {
          action: "invite",
        })
      ).status,
    ).toBe(200);
    const [contact] = await (await get("/me/contacts", student)).json();
    expect(
      (
        await write("/me/contacts/" + contact.id + "/decision", student, {
          action: "accept",
        })
      ).status,
    ).toBe(200);
    const detail = "/recruiter/students/" + student.handle;
    const discovery = "/discovery/students?q=" + headline;
    const saved = "/me/contacts/saved-students";
    expect((await get(detail, owner)).status).toBe(200);
    expect((await (await get(discovery, owner)).json()).items).toContainEqual(
      expect.objectContaining({ handle: student.handle }),
    );
    expect(
      (await write(saved + "/" + student.handle, owner, undefined, "PUT"))
        .status,
    ).toBe(200);
    expect(
      (
        await write("/me/safety/reports", owner, {
          targetType: "profile",
          reference: student.handle,
          reason: "other",
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await write("/me/safety/reports", student, {
          targetType: "opening",
          reference: opening.id,
          reason: "spam",
        })
      ).status,
    ).toBe(204);
    const block = "/me/safety/blocks/" + contact.id;
    expect((await write(block, peer)).status).toBe(404);
    expect((await write(block, student)).status).toBe(204);
    expect((await write(block, student)).status).toBe(204);
    expect(
      (
        await write("/me/safety/reports", student, {
          targetType: "recruiter",
          reference: contact.id,
          reason: "harassment",
        })
      ).status,
    ).toBe(204);
    const blocked = await get(detail, owner);
    const unavailable = await get(
      "/recruiter/students/unavailable-" + ctx.tag,
      owner,
    );
    expect(blocked.status).toBe(404);
    expect(unavailable.status).toBe(404);
    expect(await blocked.json()).toEqual(await unavailable.json());
    expect((await (await get(discovery, owner)).json()).items).toEqual([]);
    expect(await (await get(saved, owner)).json()).toEqual([]);
    expect((await get("/openings/" + opening.id, student)).status).toBe(404);
    expect(
      (await (await get(roster(opening), owner)).json()).applications,
    ).toEqual([]);
    expect(
      (await (await get("/me/applications", student)).json())[0].state,
    ).toBe("connected");
    expect(
      (await write("/me/contacts/" + contact.id + "/reveal", student)).status,
    ).toBe(403);
    expect(
      (await write("/me/contacts/" + contact.id + "/reveal", owner)).status,
    ).toBe(404);
    expect(
      (await (await get("/me/contacts", student)).json())[0],
    ).toMatchObject({ blocked: true, canReveal: false });
    expect(
      (
        await write("/me/contacts/recruiter-outreach", owner, {
          handle: student.handle,
          consent: true,
        })
      ).status,
    ).toBe(404);
    expect((await get("/admin/moderation", student)).status).toBe(403);
    const platformAdmin = await login(
      "example.test",
      "login",
      "platform_admin",
    );
    const queue = await get("/admin/moderation", platformAdmin);
    expect(queue.status).toBe(200);
    const report = (await queue.json()).find(
      ({ target, reason }) => target === student.handle && reason === "other",
    );
    expect(report).toBeDefined();
    expect(
      (
        await write(
          "/admin/moderation/" + report.id,
          platformAdmin,
          { status: "reviewed" },
          "PATCH",
        )
      ).status,
    ).toBe(204);
    expect(
      await (await get("/admin/moderation", platformAdmin)).json(),
    ).not.toContainEqual(expect.objectContaining({ id: report.id }));
    const runtime = getApp().get(DatabaseService);
    await runtime.withRequestTransaction(
      { userId: owner.id, role: "recruiter", collegeId: null },
      async (tx) => {
        expect(
          await tx.$queryRaw`SELECT id FROM public.safety_reports`,
        ).toEqual([]);
        expect(
          await tx.$queryRaw`SELECT student_user_id FROM public.recruiter_blocks`,
        ).toEqual([]);
      },
    );
    expect(
      (
        await db.query(
          "SELECT action FROM public.audit_logs WHERE actor_user_id=$1 AND action='recruiter_blocked'",
          [student.id],
        )
      ).rowCount,
    ).toBe(1);
  }, 20000);
}
