import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";

const items = (value) => value.items ?? value.applications ?? value;

export function registerPaginationCases({
  fixture,
  login,
  get,
  write,
  proof,
  form,
  studentPath,
  roster,
}) {
  test("API lists enforce the page cap and provide scoped cursors for large collections", async () => {
    const ctx = await fixture();
    const { db, student, peer, owner } = ctx;
    const admin = await login("example.test", "login", "platform_admin");
    await db.query(
      "UPDATE public.student_profiles SET visibility='recruiters_only' WHERE user_id IN ($1,$2)",
      [student.id, peer.id],
    );
    const projects = [await ctx.project(student), await ctx.project(student)];
    const peerProject = await ctx.project(peer);
    const openings = [await ctx.opening(false), await ctx.opening(false)];
    for (const [person, project, brief] of [
      [student, projects[0], openings[0]],
      [student, projects[1], openings[1]],
      [peer, peerProject, openings[0]],
    ]) {
      expect(
        (await write(studentPath(brief), person, form([proof(brief, project)])))
          .status,
      ).toBe(201);
    }
    for (const brief of openings) {
      expect(
        (
          await write("/me/contacts/student-outreach", student, {
            openingId: brief.id,
            consent: true,
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await write("/me/safety/reports", student, {
            targetType: "opening",
            reference: brief.id,
            reason: "spam",
          })
        ).status,
      ).toBe(204);
    }
    for (const person of [student, peer]) {
      expect(
        (
          await write(
            "/me/contacts/saved-students/" + person.handle,
            owner,
            undefined,
            "PUT",
          )
        ).status,
      ).toBe(200);
    }
    for (const subject of [randomUUID(), randomUUID()]) {
      await db.query(
        "INSERT INTO public.notifications(user_id,college_id,subject_id,reason) VALUES ($1,$2,$3,'deadline')",
        [student.id, student.college_id, subject],
      );
    }

    async function twoPages(path, actor, identifier = "id") {
      const first = await get(path + "?limit=1", actor);
      expect(first.status, path).toBe(200);
      const cursor = first.headers.get("x-next-cursor");
      expect(cursor, path).toBeTruthy();
      const second = await get(path + "?limit=1&cursor=" + cursor, actor);
      expect(second.status, path).toBe(200);
      const a = items(await first.json());
      const b = items(await second.json());
      expect(a, path).toHaveLength(1);
      expect(b, path).toHaveLength(1);
      expect(a[0][identifier], path).toBeTruthy();
      expect(a[0][identifier], path).not.toBe(b[0][identifier]);
      expect((await get(path + "?limit=251", actor)).status, path).toBe(400);
      expect((await get(path + "?cursor=malformed", actor)).status, path).toBe(
        400,
      );
      return cursor;
    }
    const contactCursor = await twoPages("/me/contacts", student);
    await twoPages("/me/notifications", student);
    await twoPages("/me/contacts/saved-students", owner, "handle");
    await twoPages("/me/applications", student);
    await twoPages("/admin/moderation", admin);
    await twoPages("/me/projects", student);
    await twoPages("/recruiter/openings", owner);
    await twoPages("/openings", student);
    await twoPages("/matches/openings", student, "openingId");
    await twoPages(roster(openings[0]), owner);
    expect(
      (await get("/me/notifications?cursor=" + contactCursor, student)).status,
    ).toBe(400);
    const isolated = await get("/me/contacts?cursor=" + contactCursor, peer);
    expect(isolated.status).toBe(200);
    expect(await isolated.json()).toEqual([]);

    const path = "/me/privacy/export";
    const first = await (await get(path + "?limit=1", student)).json();
    expect(first.student.profile.projects).toHaveLength(1);
    expect(first.applications).toHaveLength(1);
    expect(first.account.consentRecords).toHaveLength(1);
    expect(first.contacts.requests).toHaveLength(1);
    expect(first.notifications).toHaveLength(1);
    expect(first.safety.reports).toHaveLength(1);
    expect(first.nextCursor).toBeTruthy();
    const continuation = path + "?limit=1&cursor=" + first.nextCursor;
    expect((await get(continuation, peer)).status).toBe(400);
    const second = await (await get(continuation, student)).json();
    expect(second.student.profile.projects).toHaveLength(1);
    expect(second.student.profile.projects[0].id).not.toBe(
      first.student.profile.projects[0].id,
    );
    expect(second.student.profile.skills).toEqual([]);
    expect(second.applications[0].id).not.toBe(first.applications[0].id);
    expect(second.contacts.requests[0].id).not.toBe(
      first.contacts.requests[0].id,
    );
    expect(second.notifications[0].id).not.toBe(first.notifications[0].id);
    expect(second.safety.reports[0].id).not.toBe(first.safety.reports[0].id);
    expect((await get(path + "?limit=251", student)).status).toBe(400);
  }, 30000);
}
