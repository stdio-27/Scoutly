import { afterTimestamp, timestampKey, type Page } from "../../http-pagination";
import { Injectable, NotFoundException } from "@nestjs/common";
import type { z } from "zod";
import { loadConfig } from "../../config";
import { DatabaseService } from "../../database/database.service";
import type { RequestContext } from "../../database/request-context";
import {
  ContactEventBus,
  notificationReason,
} from "../../events/contact-events";
import {
  type ApplicationSystemReason,
  Prisma,
} from "../../generated/prisma/client";
import { MailService } from "../auth/mail.service";

type Tx = Prisma.TransactionClient;
type Reason = z.infer<typeof notificationReason>;
type Notification = {
  id: string;
  subjectId: string;
  reason: Reason;
  createdAt: Date;
  readAt: Date | null;
};
type ApplicationReason = ApplicationSystemReason;
const text: Record<Reason, string> = {
  contact_pending: "You have a new contact request.",
  contact_accepted: "A contact request was accepted.",
  contact_declined: "A contact request was declined.",
  contact_withdrawn: "A contact request was withdrawn.",
  contact_expired: "A contact request expired.",
  consent_granted: "Contact consent was granted.",
  consent_revoked: "Contact consent was revoked.",
  deadline: "An application expired before the recruiter responded.",
  opening_closed: "An application ended because the opening closed.",
  opening_filled: "An application ended because the opening was filled.",
  invite_expired:
    "An application ended because the contact invitation expired.",
};

@Injectable()
export class NotificationsService {
  exportOwnNotifications(tx: Tx, page: Page) {
    return tx.notification.findMany({
      ...page.prisma,
      select: {
        id: true,
        subjectId: true,
        reason: true,
        createdAt: true,
        readAt: true,
        emailedAt: true,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
  }
  private readonly config = loadConfig();

  constructor(
    private readonly database: DatabaseService,
    private readonly events: ContactEventBus,
    private readonly mail: MailService,
  ) {}

  async request(
    tx: Tx,
    input: {
      subjectId: string;
      userId: string;
      collegeId: string | null;
      reason: Reason;
    },
  ) {
    const [row] = await tx.$queryRaw<{ id: string | null }[]>`
      SELECT scoutly_context.create_contact_notification(${input.subjectId}::uuid, ${input.userId}::uuid,
        ${input.collegeId}::uuid, ${input.reason}) AS id
    `;
    if (row.id)
      await this.events.record(tx, {
        type: "notification.requested",
        notificationId: row.id,
      });
  }

  async applicationNotice(
    tx: Tx,
    subjectId: string,
    reason: ApplicationReason,
  ) {
    const [recipient] = await tx.$queryRaw<
      { userId: string; collegeId: string }[]
    >`
      SELECT student_user_id AS "userId", college_id AS "collegeId"
      FROM scoutly_context.contact_application_recipient(${subjectId}::uuid)
    `;
    if (!recipient)
      throw new Error("Application notice recipient is unavailable");
    await this.request(tx, { ...recipient, subjectId, reason });
  }

  async applicationNotices(tx: Tx, ids: string[]) {
    if (!ids.length) return new Map();
    const rows = await tx.$queryRaw<
      { subjectId: string; reason: ApplicationReason; at: Date }[]
    >`
      SELECT subject_id AS "subjectId", reason, created_at AS "at"
      FROM public.notifications WHERE reason IN ('deadline','opening_closed','opening_filled','invite_expired')
      AND subject_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
      ORDER BY created_at, id
    `;
    return new Map(rows.map(({ subjectId, ...notice }) => [subjectId, notice]));
  }

  async inbox(tx: Tx, page: Page) {
    const rows = await tx.$queryRaw<
      (Notification & { pageTimestamp: string })[]
    >`
      SELECT id, subject_id AS "subjectId", reason, created_at AS "createdAt", read_at AS "readAt", ${timestampKey(Prisma.sql`created_at`)}
      FROM public.notifications WHERE ${afterTimestamp(page, Prisma.sql`created_at`, Prisma.sql`id`, "desc")}
      ORDER BY created_at DESC, id LIMIT ${page.take}
    `;
    const [count] = await tx.$queryRaw<
      { unread: number }[]
    >`SELECT count(*)::int AS unread FROM public.notifications WHERE read_at IS NULL`;
    return {
      unread: count.unread,
      items: page.finish(rows).map((row) => ({
        id: row.id,
        subjectId: row.subjectId,
        reason: row.reason,
        createdAt: row.createdAt,
        readAt: row.readAt,
        message: text[row.reason],
        href:
          row.reason === "deadline" ||
          row.reason === "opening_closed" ||
          row.reason === "opening_filled" ||
          row.reason === "invite_expired"
            ? "/account/student/applications"
            : "/account/contacts",
      })),
    };
  }

  async markRead(tx: Tx, id: string) {
    const changed = await tx.$executeRaw`
      UPDATE public.notifications SET read_at = coalesce(read_at, clock_timestamp()) WHERE id = ${id}::uuid
    `;
    if (!changed) throw new NotFoundException("Notification not found.");
  }

  async preferences(tx: Tx, identity: RequestContext) {
    const [row] = await tx.$queryRaw<{ emailEnabled: boolean }[]>`
      SELECT email_enabled AS "emailEnabled" FROM public.notification_preferences WHERE user_id = ${identity.userId}::uuid
    `;
    return { emailEnabled: row?.emailEnabled ?? true };
  }

  async setPreferences(
    tx: Tx,
    identity: RequestContext,
    emailEnabled: boolean,
  ) {
    await tx.$executeRaw`INSERT INTO public.notification_preferences (user_id,college_id,email_enabled)
      VALUES (${identity.userId}::uuid,${identity.collegeId}::uuid,${emailEnabled})
      ON CONFLICT (user_id) DO UPDATE SET email_enabled = EXCLUDED.email_enabled`;
    return { emailEnabled };
  }

  async pendingEmails() {
    return this.database.withContactsTransaction(
      (tx) => tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM public.notifications WHERE email_status = 'pending'
        AND created_at < clock_timestamp() - interval '1 minute'
      ORDER BY created_at, id LIMIT 100
    `,
    );
  }

  deliver(id: string) {
    return this.database.withContactsTransaction(async (tx) => {
      const [notice] = await tx.$queryRaw<{ userId: string; reason: Reason }[]>`
        SELECT user_id AS "userId", reason FROM public.notifications WHERE id = ${id}::uuid AND email_status = 'pending' FOR UPDATE
      `;
      if (!notice) return;
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"notification-mail:" + notice.userId}, 0))`;
      const [{ email }] = await tx.$queryRaw<
        { email: string | null }[]
      >`SELECT scoutly_context.notification_recipient(${id}::uuid) AS email`;
      const [settings] = await tx.$queryRaw<
        { enabled: boolean; sent: number }[]
      >`
        SELECT coalesce((SELECT email_enabled FROM public.notification_preferences WHERE user_id = ${notice.userId}::uuid), true) AS enabled,
          (SELECT count(*)::int FROM public.notifications WHERE user_id = ${notice.userId}::uuid
            AND email_status = 'sent' AND emailed_at > clock_timestamp() - interval '24 hours') AS sent
      `;
      const required =
        notice.reason === "consent_granted" ||
        notice.reason === "consent_revoked";
      if (!email || (!required && !settings.enabled)) {
        await tx.$executeRaw`UPDATE public.notifications SET email_status = 'skipped' WHERE id = ${id}::uuid`;
        return;
      }
      if (settings.sent >= this.config.NOTIFICATION_EMAILS_PER_DAY) return;
      const link = this.config.AUTH_ORIGIN + "/account/notifications";
      try {
        await this.mail.sendAdministrativeEmail(
          email,
          required
            ? "Scoutly contact consent update"
            : "You have a Scoutly notification",
          required
            ? "You have a contact consent notice."
            : "You have an update. To unsubscribe from optional emails, open your notification preferences in Scoutly.",
          required ? link : link + "#preferences",
          id,
        );
      } catch {
        throw new Error("Notification email delivery failed");
      }
      await tx.$executeRaw`UPDATE public.notifications SET email_status = 'sent', emailed_at = clock_timestamp() WHERE id = ${id}::uuid`;
    });
  }
}
