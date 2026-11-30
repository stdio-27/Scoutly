import sharp from "sharp";
import { createRequire } from "node:module";
import { expect, test, vi } from "vitest";

const require = createRequire(import.meta.url);
const {
  PrivacyJobsService,
} = require("../dist/modules/privacy/privacy-jobs.service.js");
const {
  ProjectStorage,
} = require("../dist/modules/profiles/project-storage.js");

export function registerPrivacyTests({
  fixture,
  getApp,
  get,
  write,
  proof,
  form,
  review,
  studentPath,
}) {
  test("data export is scoped, and deletion disables access before an idempotent 30-day purge of tracked files", async () => {
    const ctx = await fixture();
    const { db, student, peer } = ctx;
    const item = await ctx.project(student);
    const uploadPath = "/me/projects/" + item.id + "/uploads";
    const image = await sharp({
      create: { width: 12, height: 12, channels: 3, background: "blue" },
    })
      .png()
      .toBuffer();
    const ticketResponse = await write(uploadPath, student, {
      mimeType: "image/png",
      byteSize: image.length,
    });
    expect(ticketResponse.status).toBe(201);
    const ticket = await ticketResponse.json();
    const storage = getApp().get(ProjectStorage);
    const realStorage = process.env.RUN_STORAGE_TESTS === "1";
    if (realStorage) {
      expect(
        (
          await fetch(ticket.url, {
            method: "PUT",
            headers: {
              "content-type": "image/png",
              "content-length": String(image.length),
            },
            body: image,
          })
        ).ok,
      ).toBe(true);
      expect(
        (await write(uploadPath + "/" + ticket.id + "/complete", student))
          .status,
      ).toBe(201);
    }
    const opening = await ctx.opening(false);
    expect(
      (await write(studentPath(opening), student, form([proof(opening, item)])))
        .status,
    ).toBe(201);
    const exported = await get("/me/privacy/export", student);
    expect(exported.status).toBe(200);
    expect(exported.headers.get("cache-control")).toBe("no-store");
    expect(exported.headers.get("content-disposition")).toContain(
      "scoutly-data.json",
    );
    const data = await exported.json();
    expect(data).toMatchObject({
      schemaVersion: 1,
      account: {
        email: student.email,
        consentRecords: [expect.any(Object), expect.any(Object)],
      },
      student: {
        profile: {
          handle: student.handle,
          projects: [expect.objectContaining({ title: item.title })],
        },
      },
      applications: [
        { proofs: [expect.objectContaining({ projectId: item.id })] },
      ],
    });
    expect(JSON.stringify(data)).not.toContain(peer.email);
    expect(
      JSON.stringify(await (await get("/me/privacy/export", peer)).json()),
    ).not.toContain(item.id);

    expect(
      (await write("/me/projects/" + item.id, student, undefined, "DELETE"))
        .status,
    ).toBe(204);
    const assets = await db.query(
      "SELECT upload_id FROM public.account_upload_assets WHERE user_id=$1",
      [student.id],
    );
    expect(assets.rows).toEqual([{ upload_id: ticket.id }]);
    await db.query(
      "UPDATE public.student_profiles SET visibility='public' WHERE user_id=$1",
      [student.id],
    );
    expect((await get("/profiles/" + student.handle, student)).status).toBe(
      200,
    );
    expect(
      (await write("/me/privacy/deletion", student, { confirm: "no" })).status,
    ).toBe(400);
    const deletion = await write("/me/privacy/deletion", student, {
      confirm: "DELETE",
    });
    expect(deletion.status).toBe(202);
    const [{ days }] = (
      await db.query(
        "SELECT extract(epoch FROM (purge_at-requested_at))/86400 AS days FROM public.account_deletions WHERE user_id=$1",
        [student.id],
      )
    ).rows;
    expect(Number(days)).toBe(30);
    expect((await get("/auth/me", student)).status).toBe(401);
    expect((await get("/profiles/" + student.handle, peer)).status).toBe(404);
    expect((await get("/auth/me", peer)).status).toBe(200);

    const jobs = getApp().get(PrivacyJobsService);
    const purge = vi.spyOn(storage, "purgeUpload");
    if (!realStorage) purge.mockResolvedValue();
    try {
      expect(await jobs.purge(student.id)).toBe(false);
      expect(purge).not.toHaveBeenCalled();
      await db.query(
        "UPDATE public.account_deletions SET requested_at=clock_timestamp()-interval '31 days', purge_at=clock_timestamp()-interval '1 day' WHERE user_id=$1",
        [student.id],
      );
      purge.mockRejectedValueOnce(new Error("synthetic object store outage"));
      await expect(jobs.purge(student.id)).rejects.toThrow(
        /synthetic object store outage/,
      );
      expect(
        (
          await db.query("SELECT id FROM public.users WHERE id=$1", [
            student.id,
          ])
        ).rowCount,
      ).toBe(1);
      await jobs.sweep();
      expect(purge).toHaveBeenCalledWith(ticket.id);
      expect(await jobs.purge(student.id)).toBe(false);
      expect(
        (
          await db.query("SELECT id FROM public.users WHERE id=$1", [
            student.id,
          ])
        ).rowCount,
      ).toBe(0);
      expect(
        (await db.query("SELECT id FROM public.users WHERE id=$1", [peer.id]))
          .rowCount,
      ).toBe(1);
      expect(
        (
          await db.query(
            "SELECT action FROM public.audit_logs WHERE resource_id=$1 AND action='account_purged'",
            [student.id],
          )
        ).rowCount,
      ).toBe(1);
      if (realStorage) {
        for (const key of [
          "pending/" + ticket.id,
          "project-images/" + ticket.id + ".webp",
        ])
          expect((await fetch(await storage.signRead(key))).status).toBe(404);
      }
    } finally {
      purge.mockRestore();
    }
  }, 20000);

  test("deleting a recruiter preserves the student's accepted application history while removing contact access", async () => {
    const ctx = await fixture();
    const { db, student, owner } = ctx;
    const project = await ctx.project(student);
    const opening = await ctx.opening(false);
    const application = await (
      await write(
        studentPath(opening),
        student,
        form([proof(opening, project)], { contactConsent: true }),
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
    expect(
      (await write("/me/privacy/deletion", owner, { confirm: "DELETE" }))
        .status,
    ).toBe(202);
    expect((await get("/openings/" + opening.id, student)).status).toBe(404);
    const reveal = () =>
      write("/me/contacts/" + contact.id + "/reveal", student);
    expect((await reveal()).status).toBe(403);
    await db.query(
      "UPDATE public.account_deletions SET requested_at=clock_timestamp()-interval '31 days', purge_at=clock_timestamp()-interval '1 day' WHERE user_id=$1",
      [owner.id],
    );
    expect(await getApp().get(PrivacyJobsService).purge(owner.id)).toBe(true);
    expect(
      (await (await get("/me/applications", student)).json()).find(
        ({ id }) => id === application.id,
      ),
    ).toMatchObject({ state: "connected" });
    expect((await reveal()).status).toBe(403);
    expect(
      (
        await db.query(
          "SELECT recruiter_user_id FROM public.contact_requests WHERE id=$1",
          [contact.id],
        )
      ).rows,
    ).toEqual([{ recruiter_user_id: null }]);
  }, 15000);
}
