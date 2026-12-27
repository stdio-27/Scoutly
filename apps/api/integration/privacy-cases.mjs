import sharp from "sharp";
import { randomUUID } from "node:crypto";
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createRequire } from "node:module";
import { expect, test, vi } from "vitest";
import { auditOptions, auditStorage } from "../scripts/storage-audit.mjs";

const require = createRequire(import.meta.url);
const {
  PrivacyJobsService,
} = require("../dist/modules/privacy/privacy-jobs.service.js");
const {
  ProjectStorage,
} = require("../dist/modules/profiles/project-storage.js");
const { DatabaseService } = require("../dist/database/database.service.js");
const { loadConfig } = require("../dist/config.js");
const {
  MatchingService,
} = require("../dist/modules/matching/matching.service.js");

export function registerPrivacyTests({
  fixture,
  getApp,
  get,
  write,
  proof,
  form,
  review,
  studentPath,
  roster,
}) {
  test.skipIf(process.env.RUN_STORAGE_TESTS !== "1")(
    "storage audit classifies real MinIO objects and deletes only eligible orphans",
    async () => {
      const { db, student, project } = await fixture();
      const { id } = await project(student);
      const config = loadConfig();
      const client = new S3Client({
        endpoint: config.S3_ENDPOINT,
        region: config.S3_REGION,
        forcePathStyle: config.S3_FORCE_PATH_STYLE,
        credentials: {
          accessKeyId: config.S3_ACCESS_KEY_ID,
          secretAccessKey: config.S3_SECRET_ACCESS_KEY,
        },
        requestChecksumCalculation: "WHEN_REQUIRED",
      });
      const bucket = "scoutly-storage-audit-" + randomUUID();
      const key = () => "project-images/" + randomUUID() + ".webp";
      const linked = key();
      const missing = key();
      const orphan = key();
      const unowned = "unrelated-object";
      await client.send(new CreateBucketCommand({ Bucket: bucket }));
      try {
        await db.query(
          "UPDATE public.projects SET media=$1::jsonb WHERE id=$2",
          [JSON.stringify([linked, missing]), id],
        );
        for (const object of [linked, orphan, unowned]) {
          await client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: object,
              Body: "fixture",
            }),
          );
        }
        expect(() => auditOptions(["--delete"])).toThrow(/confirm-delete/);
        const remove = auditOptions([
          "--delete",
          "--confirm-delete",
          "--min-age-hours=24",
        ]);
        expect(
          await auditStorage(db, client, bucket, auditOptions([])),
        ).toMatchObject({
          dryRun: true,
          unreferenced: [orphan, unowned],
          missing: expect.arrayContaining([missing]),
          deleted: [],
        });
        expect(
          (await auditStorage(db, client, bucket, remove)).deleted,
        ).toEqual([]);
        expect(
          (
            await auditStorage(
              db,
              client,
              bucket,
              remove,
              Date.now() + 25 * 3600000,
            )
          ).deleted,
        ).toEqual([orphan]);
        const remaining = await auditStorage(
          db,
          client,
          bucket,
          auditOptions([]),
        );
        expect(remaining.unreferenced).toEqual([unowned]);
        expect(remaining.missing).not.toContain(linked);
      } finally {
        for (const object of [linked, orphan, unowned])
          await client.send(
            new DeleteObjectCommand({ Bucket: bucket, Key: object }),
          );
        await client.send(new DeleteBucketCommand({ Bucket: bucket }));
        client.destroy();
      }
    },
  );

  test("deleted students disappear from recruiter reads before their evidence rows are purged", async () => {
    const ctx = await fixture();
    const { db, student, owner } = ctx;
    const marker = "deletion" + ctx.tag;
    const [{ id: profileId }] = (
      await db.query(
        "UPDATE public.student_profiles SET visibility='public',headline=$1 WHERE user_id=$2 RETURNING id",
        [marker, student.id],
      )
    ).rows;
    const project = await ctx.project(student, {
      ...ctx.initialProject,
      description: marker,
    });
    const opening = await ctx.opening(false);
    const result = await write(
      studentPath(opening),
      student,
      form([proof(opening, project)], { note: marker }),
    );
    expect(result.status).toBe(201);
    const { id: applicationId } = await result.json();

    const matching = getApp().get(MatchingService);
    await matching.activateVersion();
    await matching.recompute({ openingId: opening.id, profileId });
    const discovery = "/discovery/students?q=" + marker;
    const ranking = "/recruiter/openings/" + opening.id + "/matches";
    const saved = "/me/contacts/saved-students";
    expect((await (await get(discovery, owner)).json()).items).toContainEqual(
      expect.objectContaining({ handle: student.handle }),
    );
    expect((await (await get(ranking, owner)).json()).items).toContainEqual(
      expect.objectContaining({ handle: student.handle }),
    );
    expect(
      (await write(saved + "/" + student.handle, owner, undefined, "PUT"))
        .status,
    ).toBe(200);
    expect(await (await get(saved, owner)).json()).toContainEqual({
      handle: student.handle,
    });
    expect(
      JSON.stringify(await (await get(roster(opening), owner)).json()),
    ).toContain(marker);
    expect(
      (
        await write("/me/safety/reports", owner, {
          targetType: "profile",
          reference: student.handle,
          reason: "other",
          notes: marker,
        })
      ).status,
    ).toBe(204);

    const runtime = getApp().get(DatabaseService);
    const rawSnapshots = () =>
      runtime.withRequestTransaction(
        { userId: owner.id, role: "recruiter", collegeId: null },
        async (tx) => {
          const details = await tx.applicationDetails.findMany({
            where: { applicationId },
          });
          const proofs = await tx.applicationProof.findMany({
            where: { applicationId },
          });
          return { details, proofs };
        },
      );
    const visibleProof = async () => {
      const response = await get(roster(opening), owner);
      expect(response.status).toBe(200);
      const { applications } = await response.json();
      return applications
        .filter(({ id }) => id === applicationId)
        .flatMap(({ proofs }) => proofs);
    };
    expect(await visibleProof()).toHaveLength(1);
    expect(await rawSnapshots()).toEqual({ details: [], proofs: [] });
    expect(
      (await write("/me/privacy/deletion", student, { confirm: "DELETE" }))
        .status,
    ).toBe(202);
    expect((await (await get(discovery, owner)).json()).items).toEqual([]);
    expect((await (await get(ranking, owner)).json()).items).toEqual([]);
    expect(await (await get(saved, owner)).json()).toEqual([]);
    expect(
      (await (await get(roster(opening), owner)).json()).applications,
    ).toEqual([]);
    expect(await visibleProof()).toHaveLength(0);
    expect(await rawSnapshots()).toEqual({ details: [], proofs: [] });
    expect(
      (
        await write(review(opening, applicationId), owner, {
          action: "shortlist",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await db.query(
          "SELECT id FROM public.application_proofs WHERE application_id=$1",
          [applicationId],
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (await write("/recruiter/openings/" + opening.id + "/close", owner))
        .status,
    ).toBe(200);
    expect(
      (
        await db.query(
          "SELECT state, system_reason FROM public.applications WHERE id=$1",
          [applicationId],
        )
      ).rows,
    ).toEqual([{ state: "expired", system_reason: "opening_closed" }]);

    await db.query(
      "UPDATE public.account_deletions SET requested_at=clock_timestamp()-interval '31 days', purge_at=clock_timestamp()-interval '1 day' WHERE user_id=$1",
      [student.id],
    );
    expect(await getApp().get(PrivacyJobsService).purge(student.id)).toBe(true);
    const {
      rows: [remaining],
    } = await db.query(
      `
      SELECT EXISTS(SELECT FROM public.users WHERE id=$1) AS account,
        EXISTS(SELECT FROM public.student_profiles WHERE id=$2) AS profile,
        EXISTS(SELECT FROM public.discovery_profiles WHERE profile_id=$2) AS discovery,
        EXISTS(SELECT FROM public.projects WHERE profile_id=$2) AS projects,
        EXISTS(SELECT FROM public.saved_students WHERE student_profile_id=$2) AS saved,
        EXISTS(SELECT FROM public.match_results WHERE student_profile_id=$2) AS matches,
        EXISTS(SELECT FROM public.applications WHERE id=$3) AS application,
        EXISTS(SELECT FROM public.application_details WHERE application_id=$3) AS details,
        EXISTS(SELECT FROM public.application_proofs WHERE application_id=$3) AS proofs,
        EXISTS(SELECT FROM public.consent_records WHERE user_id=$1) AS consent,
        EXISTS(SELECT FROM public.account_deletions WHERE user_id=$1) AS deletion
    `,
      [student.id, profileId, applicationId],
    );
    expect(Object.values(remaining)).toEqual(Array(11).fill(false));
    expect(
      (
        await db.query(
          "SELECT target_ref,notes FROM public.safety_reports WHERE reporter_user_id=$1",
          [owner.id],
        )
      ).rows,
    ).toEqual([{ target_ref: profileId, notes: "" }]);
    const audited = (
      await db.query(
        "SELECT actor_user_id,action,metadata FROM public.audit_logs WHERE resource_id=$1 OR resource_id=$2 OR resource_id=$3",
        [student.id, profileId, applicationId],
      )
    ).rows;
    expect(audited).toContainEqual(
      expect.objectContaining({
        action: "account_purged",
        actor_user_id: null,
      }),
    );
    expect(
      audited.find(({ action }) => action === "account_deletion_requested")
        .actor_user_id,
    ).toBeNull();
    for (const value of [student.handle, student.email, marker])
      expect(JSON.stringify(audited)).not.toContain(value);
  }, 30000);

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
