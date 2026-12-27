import { Injectable, Logger } from "@nestjs/common";
import type { Queue } from "bullmq";
import type { Prisma } from "../../generated/prisma/client";
import { loadConfig } from "../../config";
import { DatabaseService } from "../../database/database.service";
import { MailService } from "../auth/mail.service";

export type AdminMailJob = { auditId: string };
const subjects = {
  recruiter_approved: [
    "Your recruiter account was approved",
    "Your Scoutly recruiter account is approved. Sign in to get started.",
  ],
  recruiter_rejected: [
    "Your recruiter application was reviewed",
    "Your Scoutly recruiter application was rejected. Sign in to see the reason and update your company profile.",
  ],
  college_admin_invited: [
    "You were invited to administer a college",
    "Use your invited email address to sign in to Scoutly as a college administrator.",
  ],
} as const;

@Injectable()
export class AdminMailService {
  private readonly config = loadConfig();
  private readonly logger = new Logger(AdminMailService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly mail: MailService,
  ) {}

  async record(tx: Prisma.TransactionClient, auditId: string) {
    await tx.$executeRaw`INSERT INTO public.admin_mail_outbox (id) VALUES (${auditId}::uuid)`;
  }

  private async retry(
    tx: Prisma.TransactionClient,
    id: string,
    priorAttempts: number,
  ) {
    const attempts = priorAttempts + 1;
    const dead = attempts >= this.config.OUTBOX_MAX_ATTEMPTS;
    await tx.$executeRaw`
      UPDATE public.admin_mail_outbox SET attempts = ${attempts},
        dead_at = CASE WHEN ${dead} THEN clock_timestamp() END,
        next_attempt_at = clock_timestamp() + make_interval(secs => ${Math.min(300, 2 ** attempts)}::double precision)
      WHERE id = ${id}::uuid
    `;
    if (dead)
      this.logger.error("Administrative mail entered dead-letter state: " + id);
  }

  async dispatch(queue: Queue) {
    for (let index = 0; index < 100; index++) {
      const found = await this.database.withAdminMailTransaction(async (tx) => {
        const [row] = await tx.$queryRaw<{ id: string; attempts: number }[]>`
          SELECT id, attempts FROM public.admin_mail_outbox
          WHERE processed_at IS NULL AND dead_at IS NULL AND next_attempt_at <= clock_timestamp()
          ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
        `;
        if (!row) return false;
        try {
          await queue.add(
            "admin.mail",
            { auditId: row.id },
            {
              jobId: "admin-mail-" + row.id,
              removeOnComplete: true,
              removeOnFail: true,
            },
          );
        } catch {
          await this.retry(tx, row.id, row.attempts);
          return true;
        }
        // Requeue after a lost job without making Redis the delivery ledger.
        await tx.$executeRaw`UPDATE public.admin_mail_outbox
          SET next_attempt_at = clock_timestamp() + interval '1 minute' WHERE id = ${row.id}::uuid`;
        return true;
      });
      if (!found) break;
    }
    await this.database.withAdminMailTransaction(
      (tx) => tx.$executeRaw`
      DELETE FROM public.admin_mail_outbox WHERE id IN (
        SELECT id FROM public.admin_mail_outbox
        WHERE coalesce(processed_at, dead_at) < clock_timestamp() -
          make_interval(hours => ${this.config.OUTBOX_RETENTION_HOURS}::int)
        ORDER BY coalesce(processed_at, dead_at) LIMIT 500
      )
    `,
    );
  }

  async deliver({ auditId }: AdminMailJob) {
    await this.database.withAdminMailTransaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ attempts: number }[]>`
        SELECT attempts FROM public.admin_mail_outbox WHERE id = ${auditId}::uuid
          AND processed_at IS NULL AND dead_at IS NULL FOR UPDATE
      `;
      if (!row) return;
      const [recipient] = await tx.$queryRaw<
        { action: keyof typeof subjects; email: string }[]
      >`
        SELECT action, email FROM scoutly_context.admin_mail_recipient(${auditId}::uuid)
      `;
      if (recipient) {
        const [subject, body] = subjects[recipient.action];
        try {
          await this.mail.sendAdministrativeEmail(
            recipient.email,
            subject,
            body,
            this.config.AUTH_ORIGIN + "/login",
            auditId,
          );
        } catch {
          await this.retry(tx, auditId, row.attempts);
          return;
        }
      }
      await tx.$executeRaw`UPDATE public.admin_mail_outbox
        SET processed_at = clock_timestamp() WHERE id = ${auditId}::uuid`;
    });
  }
}
