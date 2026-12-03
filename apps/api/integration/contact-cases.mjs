import { randomUUID } from "node:crypto";
import { Logger } from "@nestjs/common";
import { Queue, QueueEvents, Worker } from "bullmq";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test, vi } from "vitest";

const require = createRequire(import.meta.url);
const {
  ContactJobsService,
} = require("../dist/modules/contacts/contact-jobs.service.js");
const { MailService } = require("../dist/modules/auth/mail.service.js");
const { DatabaseService } = require("../dist/database/database.service.js");

export function registerContactTests({
  fixture,
  getApp,
  getRedis,
  get,
  write,
  proof,
  form,
  review,
  recruiterPath,
  studentPath,
}) {
  const base = "/me/contacts";
  const notifications = "/me/notifications";
  const path = (contact, action) => base + "/" + contact.id + "/" + action;
  const list = async (actor) => (await get(base, actor)).json();
  const appList = async (actor) =>
    (await get("/me/applications", actor)).json();
  const status = async (actor, application) =>
    (await appList(actor)).find(({ id }) => id === application.id).state;
  const decide = (contact, actor, action, consent) =>
    write(path(contact, "decision"), actor, {
      action,
      ...(consent ? { consent } : {}),
    });

  async function submit(ctx, item, options = {}) {
    const response = await write(
      studentPath(item),
      ctx.student,
      form([proof(item, ctx.projectForContact)], options),
    );
    expect(response.status).toBe(201);
    return response.json();
  }

  async function prepare() {
    const ctx = await fixture();
    ctx.projectForContact = await ctx.project(ctx.student);
    return ctx;
  }

  async function invite(ctx, options = {}) {
    const item = await ctx.opening();
    const application = await submit(ctx, item, options);
    const endpoint = review(item, application.id);
    expect(
      (await write(endpoint, ctx.owner, { action: "invite" })).status,
    ).toBe(409);
    expect(
      (await write(endpoint, ctx.other, { action: "invite" })).status,
    ).toBe(404);
    expect(
      (await write(endpoint, ctx.owner, { action: "shortlist" })).status,
    ).toBe(200);
    expect(
      (await write(endpoint, ctx.owner, { action: "invite" })).status,
    ).toBe(200);
    expect(
      (await write(endpoint, ctx.owner, { action: "invite" })).status,
    ).toBe(200);
    const contact = (await list(ctx.student)).find(
      (row) => row.applicationId === application.id,
    );
    expect(contact).toMatchObject({ state: "pending", canReveal: false });
    expect(await status(ctx.student, application)).toBe("invited");
    return { item, application, contact, endpoint };
  }

  test("contact invites require separate consent, reveal both directions and respect revocation and closure", async () => {
    const ctx = await prepare();
    const { student, owner, peer, db } = ctx;
    const studentPhone = "+91 555 012 1212";
    const recruiterPhone = "+91 555 082 9898";
    const studentLink = "https://www.linkedin.com/in/scoutly-student-test";
    const recruiterLink = "https://www.linkedin.com/in/scoutly-recruiter-test";
    for (const [actor, phone, linkedin] of [
      [student, studentPhone, studentLink],
      [owner, recruiterPhone, recruiterLink],
    ]) {
      expect(
        (
          await write(
            base + "/preferences",
            actor,
            { shareEmail: true, phone, linkedin },
            "PUT",
          )
        ).status,
      ).toBe(200);
      expect(
        await (await get(base + "/preferences", actor)).json(),
      ).toMatchObject({ shareEmail: true, phone, linkedin });
    }
    const stored = (
      await db.query(
        "SELECT * FROM public.contact_preferences WHERE user_id IN ($1,$2)",
        [student.id, owner.id],
      )
    ).rows;
    expect(stored).toHaveLength(2);
    expect(stored.find(({ user_id }) => user_id === owner.id)).toMatchObject({
      college_id: null,
      organization_id: expect.any(String),
    });
    const { item, application, contact } = await invite(ctx);
    const reveal = (actor) => write(path(contact, "reveal"), actor);
    expect((await reveal(peer)).status).toBe(404);
    expect((await reveal(student)).status).toBe(403);
    expect((await decide(contact, student, "accept")).status).toBe(409);
    expect((await decide(contact, student, "accept", true)).status).toBe(200);
    expect((await decide(contact, student, "accept", true)).status).toBe(200);
    expect(await status(student, application)).toBe("connected");
    expect(
      await (
        await get("/openings/" + item.id + "/application-options", student)
      ).json(),
    ).toMatchObject({ openCount: 0 });
    const back = await reveal(student);
    expect(back.status).toBe(200);
    expect(back.headers.get("cache-control")).toBe("no-store");
    expect(await back.json()).toEqual({
      email: owner.email,
      phone: recruiterPhone,
      linkedin: recruiterLink,
    });
    expect(await (await reveal(owner)).json()).toEqual({
      email: student.email,
      phone: studentPhone,
      linkedin: studentLink,
    });
    expect((await write(recruiterPath(item) + "/fill", owner)).status).toBe(
      200,
    );
    expect(await status(student, application)).toBe("connected");
    expect(await (await reveal(student)).json()).toMatchObject({
      phone: recruiterPhone,
    });
    expect(
      (
        await write(
          base + "/preferences",
          student,
          { shareEmail: false, phone: null, linkedin: studentLink },
          "PUT",
        )
      ).status,
    ).toBe(200);
    expect(await (await reveal(owner)).json()).toEqual({
      email: null,
      phone: null,
      linkedin: studentLink,
    });
    expect(
      (
        await write(
          path(contact, "consent"),
          student,
          { consent: false },
          "PUT",
        )
      ).status,
    ).toBe(200);
    for (const actor of [owner, student]) {
      const revoked = await reveal(actor);
      expect(revoked.status).toBe(403);
      expect(revoked.headers.get("cache-control")).toBe("no-store");
      expect(await revoked.json()).toEqual({
        statusCode: 403,
        error: "Forbidden",
        message: "Mutual contact consent is required.",
      });
    }
    const audit = (
      await db.query(
        "SELECT action, actor_user_id, metadata FROM public.audit_logs WHERE resource_id IN ($1,$2)",
        [contact.id, application.id],
      )
    ).rows;
    expect(
      audit.filter(({ action }) => action === "application_connected"),
    ).toHaveLength(1);
    expect(
      audit.filter(({ action }) => action === "contact_accepted"),
    ).toHaveLength(1);
    expect(
      audit.filter(({ action }) => action === "contact_revealed"),
    ).toHaveLength(4);
    const outbox = (await db.query("SELECT payload FROM public.contact_outbox"))
      .rows;
    const contactNotices = (
      await db.query(
        "SELECT user_id, reason FROM public.notifications WHERE subject_id=$1",
        [contact.id],
      )
    ).rows;
    expect(
      contactNotices.filter(({ reason }) => reason === "contact_accepted"),
    ).toEqual([{ user_id: owner.id, reason: "contact_accepted" }]);
    expect(
      contactNotices.filter(({ reason }) => reason === "contact_pending"),
    ).toEqual([{ user_id: student.id, reason: "contact_pending" }]);
    const serialized = JSON.stringify({
      stored,
      audit,
      outbox,
      contactNotices,
    });
    for (const value of [
      student.email,
      owner.email,
      studentPhone,
      recruiterPhone,
      studentLink,
      recruiterLink,
    ])
      expect(serialized).not.toContain(value);
  }, 20000);

  test("contact reveal denial is identical before consent and after revocation", async () => {
    const ctx = await prepare();
    const { student, owner } = ctx;
    const { contact } = await invite(ctx);
    const reveal = () => write(path(contact, "reveal"), owner);
    const first = await reveal();
    const denial = await first.text();
    expect(first.status).toBe(403);
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect((await decide(contact, student, "accept", true)).status).toBe(200);
    expect(
      (
        await write(
          path(contact, "consent"),
          student,
          { consent: false },
          "PUT",
        )
      ).status,
    ).toBe(200);
    const revoked = await reveal();
    expect(revoked.status).toBe(first.status);
    for (const name of ["content-type", "cache-control", "content-length"])
      expect(revoked.headers.get(name)).toBe(first.headers.get(name));
    expect(await revoked.text()).toBe(denial);
  }, 15000);

  test("application invitations map recruiter retraction, student refusal and worker expiry and release their slots", async () => {
    const ctx = await prepare();
    const { db, student, owner } = ctx;
    const jobs = getApp().get(ContactJobsService);
    const [retracted, withdrawn, expiring] = [
      await invite(ctx),
      await invite(ctx),
      await invite(ctx, { contactConsent: true }),
    ];
    expect(expiring.contact.myConsent).toBe(true);
    const openCount = async () =>
      (
        await (
          await get(
            "/openings/" + expiring.item.id + "/application-options",
            student,
          )
        ).json()
      ).openCount;
    expect(await openCount()).toBe(3);
    for (let retry = 0; retry < 2; retry++) {
      expect(
        (
          await write(retracted.endpoint, owner, {
            action: "decline",
            reason: "other",
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await write(
            "/me/applications/" + withdrawn.application.id + "/withdraw",
            student,
          )
        ).status,
      ).toBe(200);
    }
    expect(await openCount()).toBe(1);
    await jobs.expire(expiring.contact.id);
    expect(await status(student, expiring.application)).toBe("invited");
    await db.query(
      "UPDATE public.contact_requests SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1",
      [expiring.contact.id],
    );
    await jobs.expire(expiring.contact.id);
    await jobs.expire(expiring.contact.id);
    expect(await openCount()).toBe(0);
    const { rows: expiryNotices } = await db.query(
      "SELECT user_id, reason FROM public.notifications WHERE subject_id IN ($1,$2) AND reason IN ('invite_expired','contact_expired') ORDER BY reason",
      [expiring.application.id, expiring.contact.id],
    );
    expect(expiryNotices).toEqual([
      { user_id: owner.id, reason: "contact_expired" },
      { user_id: student.id, reason: "invite_expired" },
    ]);
    for (const [record, appState, contactState] of [
      [retracted, "declined", "withdrawn"],
      [withdrawn, "withdrawn", "declined"],
      [expiring, "expired", "expired"],
    ]) {
      const [row] = (
        await db.query(
          "SELECT a.state::text AS app, cr.state AS contact FROM public.applications a JOIN public.contact_requests cr ON cr.application_id=a.id WHERE a.id=$1",
          [record.application.id],
        )
      ).rows;
      expect(row).toEqual({ app: appState, contact: contactState });
      const audit = (
        await db.query(
          "SELECT action FROM public.audit_logs WHERE resource_id=$1 AND action=$2",
          [record.contact.id, "contact_" + contactState],
        )
      ).rows;
      expect(audit).toHaveLength(1);
    }
  }, 24000);

  test("contact acceptance races with decline, closure and the sweeper without deadlocks or split states", async () => {
    const ctx = await prepare();
    const { db, student, owner } = ctx;
    const jobs = getApp().get(ContactJobsService);
    const first = await invite(ctx);
    const accept = (item) => decide(item.contact, student, "accept", true);
    const both = await Promise.all([
      accept(first),
      decide(first.contact, student, "decline"),
    ]);
    expect(both.map((item) => item.status).sort()).toEqual([200, 409]);
    const retraction = await invite(ctx);
    const retracted = await Promise.all([
      accept(retraction),
      write(retraction.endpoint, owner, { action: "decline", reason: "other" }),
    ]);
    expect(retracted.map((item) => item.status).sort()).toEqual([200, 409]);
    const second = await invite(ctx);
    const [accepted, closed] = await Promise.all([
      accept(second),
      write(recruiterPath(second.item) + "/close", owner),
    ]);
    expect(closed.status).toBe(200);
    expect([200, 409]).toContain(accepted.status);
    expect(await status(student, second.application)).toBe(
      accepted.ok ? "connected" : "expired",
    );
    const third = await invite(ctx);
    await db.query(
      "UPDATE public.contact_requests SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1",
      [third.contact.id],
    );
    const queue = { add: vi.fn().mockResolvedValue({}) };
    const [afterSweep] = await Promise.all([accept(third), jobs.sweep(queue)]);
    expect(afterSweep.status).toBe(409);
    expect(await status(student, third.application)).toBe("expired");
    const { rowCount } = await db.query(`
      SELECT a.id FROM public.applications a LEFT JOIN public.contact_requests c ON c.application_id=a.id
      WHERE (a.state = 'invited') IS DISTINCT FROM coalesce(c.state = 'pending', false)
        OR (a.state = 'connected') IS DISTINCT FROM coalesce(c.state = 'accepted', false)
    `);
    expect(rowCount).toBe(0);
  }, 28000);

  test("contact outbox survives dispatch failure, retries with stable IDs, deduplicates delivery and cleans processed rows", async () => {
    const ctx = await prepare();
    const { db, student, owner } = ctx;
    await write(
      notifications + "/preferences",
      owner,
      { emailEnabled: false },
      "PUT",
    );
    const { contact } = await invite(ctx);
    expect((await decide(contact, student, "accept", true)).status).toBe(200);
    const jobs = getApp().get(ContactJobsService);
    const { rows: notices } = await db.query(
      "SELECT id, user_id, reason FROM public.notifications WHERE subject_id=$1",
      [contact.id],
    );
    const queue = {
      add: vi.fn().mockRejectedValue(new Error("queue offline")),
    };
    await jobs.dispatch(queue);
    const { rows: pending } = await db.query(
      "SELECT id FROM public.contact_outbox WHERE payload->>'requestId'=$1 AND processed_at IS NULL AND attempts>0",
      [contact.id],
    );
    expect(pending).toHaveLength(1);
    await db.query(
      "UPDATE public.contact_outbox SET next_attempt_at=clock_timestamp() WHERE processed_at IS NULL AND dead_at IS NULL",
    );
    queue.add.mockResolvedValue({});
    await jobs.dispatch(queue);
    expect(
      queue.add.mock.calls
        .filter(([, event]) => event.requestId === contact.id)
        .map(([, , options]) => options.jobId),
    ).toEqual([
      "contact-event-" + pending[0].id,
      "contact-event-" + pending[0].id,
    ]);
    const mail = vi
      .spyOn(getApp().get(MailService), "sendAdministrativeEmail")
      .mockResolvedValue();
    try {
      const required = notices.find(
        ({ reason }) => reason === "consent_granted",
      );
      const optional = notices.find(
        ({ reason }) => reason === "contact_accepted",
      );
      expect(required.user_id).toBe(owner.id);
      await Promise.all([
        jobs.deliver(required.id),
        jobs.deliver(required.id),
        jobs.deliver(optional.id),
      ]);
      expect(mail).toHaveBeenCalledTimes(1);
      const [, subject, body, link] = mail.mock.calls[0];
      expect(link).toContain("/account/notifications");
      for (const identity of [
        student.email,
        owner.email,
        student.handle,
        ctx.projectForContact.title,
        ctx.tag,
      ])
        expect(subject + body + link).not.toContain(identity);
    } finally {
      mail.mockRestore();
    }
    await db.query(
      "UPDATE public.contact_outbox SET processed_at=clock_timestamp()-interval '8 days' WHERE id=$1",
      [pending[0].id],
    );
    await jobs.sweep(queue);
    expect(
      (
        await db.query("SELECT id FROM public.contact_outbox WHERE id=$1", [
          pending[0].id,
        ])
      ).rowCount,
    ).toBe(0);
    const dead = await invite(ctx);
    const [{ id: eventId }] = (
      await db.query(
        `UPDATE public.contact_outbox SET attempts=7, next_attempt_at=clock_timestamp()
       WHERE contact_request_id=$1 RETURNING id`,
        [dead.contact.id],
      )
    ).rows;
    const logger = vi.spyOn(jobs.logger, "error").mockImplementation(() => {});
    try {
      queue.add.mockRejectedValue(new Error("queue offline"));
      await jobs.dispatch(queue);
      await jobs.dispatch(queue);
      const [entry] = (
        await db.query(
          "SELECT attempts, dead_at FROM public.contact_outbox WHERE id=$1",
          [eventId],
        )
      ).rows;
      expect(entry).toMatchObject({ attempts: 8, dead_at: expect.any(Date) });
      expect(
        logger.mock.calls.filter(([message]) => message.includes(eventId)),
      ).toEqual([
        ["Contact outbox event entered dead-letter state: " + eventId],
      ]);
    } finally {
      logger.mockRestore();
    }
  }, 20000);

  test("a committed notification survives lost dispatch and BullMQ replay delivers once with no contact data", async () => {
    const ctx = await prepare();
    const { db, student, owner } = ctx;
    const phone = "+91 555 019 3487";
    const linkedin = "https://www.linkedin.com/in/dispatch-privacy-test";
    expect(
      (
        await write(
          base + "/preferences",
          student,
          { shareEmail: true, phone, linkedin },
          "PUT",
        )
      ).status,
    ).toBe(200);
    const { contact } = await invite(ctx);
    const [notice] = (
      await db.query(
        "SELECT id,email_status FROM public.notifications WHERE subject_id=$1 AND user_id=$2 AND reason='contact_pending'",
        [contact.id, student.id],
      )
    ).rows;
    const [durable] = (
      await db.query(
        "SELECT id,payload,processed_at FROM public.contact_outbox WHERE payload->>'notificationId'=$1",
        [notice.id],
      )
    ).rows;
    expect(notice.email_status).toBe("pending");
    expect(durable.processed_at).toBeNull();
    const jobs = getApp().get(ContactJobsService);
    const loggers = ["log", "error", "warn", "debug", "verbose"].map((name) =>
      vi.spyOn(Logger.prototype, name).mockImplementation(() => {}),
    );
    const mail = vi
      .spyOn(getApp().get(MailService), "sendAdministrativeEmail")
      .mockResolvedValue();
    const connection = getRedis().duplicate({ maxRetriesPerRequest: null });
    const name = "scoutly-test-replay-" + randomUUID();
    const queue = new Queue(name, { connection });
    const events = new QueueEvents(name, { connection });
    const processedPayloads = [];
    const worker = new Worker(
      name,
      (job) => {
        processedPayloads.push(job.data);
        return jobs.consume(job.data, queue);
      },
      { connection },
    );
    try {
      await jobs.dispatch({
        add: async (_type, event) => {
          if (event.id === durable.id)
            throw new Error("simulated outage before publish");
        },
      });
      const [failedDispatch] = (
        await db.query(
          "SELECT attempts,processed_at FROM public.contact_outbox WHERE id=$1",
          [durable.id],
        )
      ).rows;
      expect(failedDispatch).toEqual({ attempts: 1, processed_at: null });
      expect(mail).toHaveBeenCalledTimes(0);
      await db.query(
        "UPDATE public.contact_outbox SET next_attempt_at=clock_timestamp() WHERE id=$1",
        [durable.id],
      );
      await events.waitUntilReady();
      await worker.waitUntilReady();
      let published;
      await jobs.dispatch({
        add: async (type, event, options) => {
          if (event.id === durable.id)
            published = await queue.add(type, event, {
              ...options,
              removeOnComplete: false,
            });
        },
      });
      expect(published.id).toBe("contact-event-" + durable.id);
      await published.waitUntilFinished(events, 5000);
      const replay = await queue.add("contact.event", durable.payload);
      await replay.waitUntilFinished(events, 5000);
      expect(mail).toHaveBeenCalledTimes(1);
      const [recipient, subject, body, link, deliveryId] = mail.mock.calls[0];
      expect([recipient, deliveryId]).toEqual([student.email, notice.id]);
      const inApp = (await (await get(notifications, student)).json()).items;
      expect(inApp.filter(({ id }) => id === notice.id)).toHaveLength(1);
      expect(processedPayloads).toEqual([durable.payload, durable.payload]);
      expect(durable.payload).toEqual({
        id: durable.id,
        type: "notification.requested",
        notificationId: notice.id,
      });
      const [stored] = (
        await db.query(
          "SELECT id,phone_ciphertext,linkedin_ciphertext FROM public.contact_preferences WHERE user_id=$1",
          [student.id],
        )
      ).rows;
      expect(stored.phone_ciphertext).toMatch(/^v2\.[0-9a-f]{32}\./);
      expect(stored.linkedin_ciphertext).toMatch(/^v2\.[0-9a-f]{32}\./);
      const audits = (
        await db.query(
          "SELECT metadata FROM public.audit_logs WHERE resource_id IN ($1,$2)",
          [contact.id, student.id],
        )
      ).rows;
      const artifacts = JSON.stringify({
        stored,
        audits,
        processedPayloads,
        logs: loggers.map((log) => log.mock.calls),
        subject,
        body,
        link,
      });
      for (const value of [
        phone,
        linkedin,
        student.email,
        student.handle,
        owner.email,
        ctx.projectForContact.title,
      ])
        expect(artifacts).not.toContain(value);
    } finally {
      for (const log of loggers) log.mockRestore();
      mail.mockRestore();
      await worker.close();
      await events.close();
      await queue.obliterate({ force: true });
      await queue.close();
      connection.disconnect();
    }
  }, 20000);

  test("contact and notification backfills are idempotent and legacy proof consent cannot reveal", async () => {
    const ctx = await prepare();
    const { db, student, owner } = ctx;
    const { application, contact } = await invite(ctx);
    const closing = await invite(ctx);
    expect(
      (await write(recruiterPath(closing.item) + "/fill", owner)).status,
    ).toBe(200);
    const source = readFileSync(
      new URL(
        "../prisma/migrations/20261128001500_contacts_and_notifications/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const backfill = source.match(
      /INSERT INTO public.contact_requests[\s\S]+?ON CONFLICT \(application_id\) DO NOTHING;/,
    )[0];
    const notices = source.match(
      /INSERT INTO public.notifications[\s\S]+?ON CONFLICT \(user_id, subject_id, reason\) DO NOTHING;/,
    )[0];
    const transaction = await db.connect();
    try {
      await transaction.query("BEGIN");
      await transaction.query(
        "DELETE FROM public.contact_requests WHERE id=$1",
        [contact.id],
      );
      await transaction.query(backfill);
      await transaction.query(backfill);
      await transaction.query(
        "DELETE FROM public.notifications WHERE subject_id=$1",
        [closing.application.id],
      );
      await transaction.query(notices);
      await transaction.query(notices);
      expect(
        (
          await transaction.query(
            "SELECT reason, email_status FROM public.notifications WHERE subject_id=$1",
            [closing.application.id],
          )
        ).rows,
      ).toEqual([{ reason: "opening_filled", email_status: "skipped" }]);
      const { rows } = await transaction.query(
        "SELECT state, student_consented, recruiter_consented FROM public.contact_requests WHERE application_id=$1",
        [application.id],
      );
      expect(rows).toEqual([
        {
          state: "pending",
          student_consented: false,
          recruiter_consented: false,
        },
      ]);
      await transaction.query("ROLLBACK");
    } finally {
      transaction.release();
    }
    expect((await decide(contact, student, "accept")).status).toBe(409);
  }, 20000);

  test("the delayed contact expiry job consumes a durable event and is idempotent on retry", async () => {
    const ctx = await prepare();
    const { db, student } = ctx;
    const { contact, application } = await invite(ctx, {
      contactConsent: true,
    });
    const jobs = getApp().get(ContactJobsService);
    const connection = getRedis().duplicate({ maxRetriesPerRequest: null });
    const queueName = "scoutly-test-contact-" + randomUUID();
    const queue = new Queue(queueName, { connection });
    const events = new QueueEvents(queueName, { connection });
    const worker = new Worker(
      queueName,
      ({ data }) => jobs.expire(data.requestId),
      { connection },
    );
    try {
      await events.waitUntilReady();
      await worker.waitUntilReady();
      const [{ payload }] = (
        await db.query(
          "SELECT payload FROM public.contact_outbox WHERE contact_request_id=$1",
          [contact.id],
        )
      ).rows;
      await jobs.consume(payload, queue);
      await jobs.consume(payload, queue);
      const delayed = await queue.getJob("contact-expiry-" + contact.id);
      expect(await delayed.getState()).toBe("delayed");
      expect(delayed.data).toEqual({ requestId: contact.id });
      await db.query(
        "UPDATE public.contact_requests SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [contact.id],
      );
      const complete = delayed.waitUntilFinished(events, 5000);
      await delayed.promote();
      await complete;
      await jobs.expire(contact.id);
      expect(await status(student, application)).toBe("expired");
      expect(
        (
          await db.query(
            "SELECT id FROM public.audit_logs WHERE resource_id=$1 AND action='contact_expired'",
            [contact.id],
          )
        ).rowCount,
      ).toBe(1);
    } finally {
      await worker.close();
      await events.close();
      await queue.obliterate({ force: true });
      await queue.close();
      connection.disconnect();
    }
  }, 15000);

  test("contact RLS blocks cross-college and unapproved access, and saved profiles follow visibility", async () => {
    const ctx = await prepare();
    const { db, student, owner, peer, other, pending } = ctx;
    const item = await invite(ctx);
    const [{ id: noticeId }] = (
      await db.query(
        "SELECT id FROM public.notifications WHERE subject_id=$1 AND user_id=$2 AND reason='contact_pending'",
        [item.contact.id, student.id],
      )
    ).rows;
    const runtime = getApp().get(DatabaseService);
    const collegeId = (
      await db.query("SELECT college_id FROM public.users WHERE id=$1", [
        peer.id,
      ])
    ).rows[0].college_id;
    await runtime.withRequestTransaction(
      { role: "student", userId: peer.id, collegeId },
      async (tx) => {
        expect(
          await tx.$queryRaw`SELECT id FROM public.contact_requests WHERE id=${item.contact.id}::uuid`,
        ).toEqual([]);
        expect(
          await tx.$queryRaw`SELECT * FROM scoutly_context.reveal_contact_values(${item.contact.id}::uuid)`,
        ).toEqual([]);
        expect(
          await tx.$queryRaw`SELECT id FROM public.contact_preferences`,
        ).toEqual([]);
        expect(
          await tx.$queryRaw`SELECT id FROM public.applications WHERE id=${item.application.id}::uuid`,
        ).toEqual([]);
        expect(
          await tx.$queryRaw`SELECT application_id FROM public.application_details WHERE application_id=${item.application.id}::uuid`,
        ).toEqual([]);
        expect(
          await tx.$queryRaw`SELECT application_id FROM public.application_proofs WHERE application_id=${item.application.id}::uuid`,
        ).toEqual([]);
        expect(
          await tx.$queryRaw`SELECT id FROM public.notifications WHERE id=${noticeId}::uuid`,
        ).toEqual([]);
      },
    );
    expect((await decide(item.contact, peer, "accept", true)).status).toBe(404);
    expect(
      (
        await write(
          "/me/applications/" + item.application.id + "/withdraw",
          peer,
        )
      ).status,
    ).toBe(404);
    expect(
      (await write(notifications + "/" + noticeId + "/read", peer)).status,
    ).toBe(404);
    expect(
      (await (await get(notifications, student)).json()).items,
    ).toContainEqual(expect.objectContaining({ id: noticeId, readAt: null }));
    expect(
      (
        await write(base + "/recruiter-outreach", pending, {
          handle: student.handle,
          consent: true,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await write(base + "/recruiter-outreach", owner, {
          handle: student.handle,
          consent: true,
        })
      ).status,
    ).toBe(404);
    await db.query(
      "UPDATE public.student_profiles SET visibility='recruiters_only' WHERE user_id=$1",
      [student.id],
    );
    const saved = base + "/saved-students";
    expect(
      (await write(saved + "/" + student.handle, owner, undefined, "PUT"))
        .status,
    ).toBe(200);
    expect(await (await get(saved, owner)).json()).toEqual([
      { handle: student.handle },
    ]);
    expect(await (await get(saved, other)).json()).toEqual([]);
    const summary = await (await get(base + "/activity", student)).json();
    expect(summary).toEqual([
      expect.objectContaining({ contacts: 1, views: 0 }),
    ]);
    expect(
      (await get("/recruiter/students/" + student.handle, owner)).status,
    ).toBe(200);
    const masked = await ctx.opening();
    const maskedApplication = await submit(ctx, masked);
    expect(await (await get(base + "/activity", student)).json()).toEqual([]);
    expect(
      (
        await write(review(masked, maskedApplication.id), owner, {
          action: "shortlist",
        })
      ).status,
    ).toBe(200);
    expect(await (await get(base + "/activity", student)).json()).toEqual([
      expect.objectContaining({ contacts: 1, views: 1 }),
    ]);
    await db.query(
      "UPDATE public.student_profiles SET visibility='hidden' WHERE user_id=$1",
      [student.id],
    );
    expect(await (await get(saved, owner)).json()).toEqual([]);
    expect(
      (
        await write(
          path(item.contact, "consent"),
          other,
          { consent: true },
          "PUT",
        )
      ).status,
    ).toBe(404);
  }, 15000);

  test("contact quotas use rolling 24-hour windows and serialize the final slot for each actor", async () => {
    const ctx = await prepare();
    const { db, student, peer, owner } = ctx;
    await db.query(
      "UPDATE public.student_profiles SET visibility='recruiters_only' WHERE user_id IN ($1,$2)",
      [student.id, peer.id],
    );
    await db.query(
      `
      INSERT INTO public.contact_requests (college_id, student_user_id, recruiter_user_id, organization_id,
        initiated_by,state,created_at,expires_at,resolved_at)
      SELECT u.college_id,u.id,r.user_id,r.organization_id,c.initiator,'expired',
        clock_timestamp() - CASE WHEN n = c.total THEN interval '25 hours' ELSE interval '2 hours' END,
        clock_timestamp() - interval '1 hour',clock_timestamp() - interval '1 hour'
      FROM public.users u, public.recruiters r, (VALUES ('recruiter',20),('student',5)) c(initiator,total)
      CROSS JOIN LATERAL generate_series(1,c.total) n
      WHERE u.id = $1 AND r.user_id = $2
    `,
      [student.id, owner.id],
    );

    const runtime = getApp().get(DatabaseService);
    await runtime.withRequestTransaction(
      { role: "recruiter", userId: owner.id, collegeId: null },
      async (tx) => {
        await tx.$queryRaw`SELECT set_config('scoutly.discovery_scope','opted_in',true)`;
        expect(
          await tx.$queryRaw`SELECT id FROM scoutly_context.contact_visible_profile(NULL,${peer.handle})`,
        ).toEqual([]);
      },
    );
    const recruiterResults = await Promise.all(
      [student, peer].map(({ handle }) =>
        write(base + "/recruiter-outreach", owner, { handle, consent: true }),
      ),
    );
    expect(recruiterResults.map((response) => response.status).sort()).toEqual([
      200, 429,
    ]);
    const studentResults = await Promise.all(
      [await ctx.opening(false), await ctx.opening(false)].map(({ id }) =>
        write(base + "/student-outreach", student, {
          openingId: id,
          consent: true,
        }),
      ),
    );
    expect(studentResults.map((response) => response.status).sort()).toEqual([
      200, 429,
    ]);
  }, 20000);
}
