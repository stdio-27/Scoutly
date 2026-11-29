import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { Queue } from "bullmq";
import { loadConfig } from "../../config";
import { DatabaseService } from "../../database/database.service";
import { ContactEventBus, contactEvent } from "../../events/contact-events";
import { NotificationsService } from "../notifications/notifications.service";
import { ContactWorkflowService } from "./contact-workflow.service";
import { ContactsService } from "./contacts.service";

const jobOptions = {
  attempts: 5,
  backoff: { type: "exponential", delay: 1000 },
  removeOnComplete: true,
  removeOnFail: 100,
};

@Injectable()
export class ContactJobsService {
  private readonly config = loadConfig();
  private readonly logger = new Logger(ContactJobsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly events: ContactEventBus,
    private readonly workflow: ContactWorkflowService,
    private readonly contacts: ContactsService,
    private readonly notifications: NotificationsService,
  ) {}

  consume(payload: unknown, queue: Queue) {
    return this.events.dispatch<void>(payload, {
      "contact.expiry_scheduled": async (event) => {
        await queue.add(
          "contact.expire",
          { requestId: event.requestId },
          {
            ...jobOptions,
            jobId: "contact-expiry-" + event.requestId,
            delay: Math.max(0, Date.parse(event.expiresAt) - Date.now()),
          },
        );
      },
      "notification.requested": (event) =>
        this.notifications.deliver(event.notificationId),
    });
  }

  async expire(requestId: string) {
    try {
      await this.database.withContactsTransaction((tx) =>
        this.workflow.expire(tx, requestId),
      );
    } catch (error) {
      if (!(error instanceof NotFoundException)) throw error;
    }
  }

  private async publishOne(queue: Queue) {
    const result = await this.database.withContactsTransaction(async (tx) => {
      const [row] = await tx.$queryRaw<
        { id: string; payload: unknown; attempts: number }[]
      >`
        SELECT id, payload, attempts FROM public.contact_outbox WHERE processed_at IS NULL AND dead_at IS NULL
          AND next_attempt_at <= clock_timestamp() ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
      `;
      if (!row) return { found: false } as const;
      try {
        const event = contactEvent.parse(row.payload);
        if (event.id !== row.id) throw new Error("Mismatched outbox ID");
        await queue.add("contact.event", event, {
          ...jobOptions,
          jobId: "contact-event-" + row.id,
        });
      } catch {
        const attempts = row.attempts + 1;
        const dead = attempts >= this.config.OUTBOX_MAX_ATTEMPTS;
        await tx.$executeRaw`UPDATE public.contact_outbox SET attempts = ${attempts},
          dead_at = CASE WHEN ${dead} THEN clock_timestamp() ELSE NULL END,
          next_attempt_at = clock_timestamp() + make_interval(secs => ${Math.min(300, 2 ** attempts)}::double precision)
          WHERE id = ${row.id}::uuid`;
        return { found: true, deadId: dead ? row.id : null } as const;
      }
      await tx.$executeRaw`UPDATE public.contact_outbox SET processed_at = clock_timestamp() WHERE id = ${row.id}::uuid`;
      return { found: true, deadId: null } as const;
    });
    if (result.found && result.deadId)
      this.logger.error(
        "Contact outbox event entered dead-letter state: " + result.deadId,
      );
    return result.found;
  }

  async dispatch(queue: Queue) {
    for (let index = 0; index < 100; index++)
      if (!(await this.publishOne(queue))) break;
  }

  async sweep(queue: Queue) {
    await this.dispatch(queue);
    const pending = await this.database.withContactsTransaction((tx) =>
      this.contacts.expireCandidates(tx),
    );
    for (const { id } of pending) await this.expire(id);
    const retryPeriod = Math.floor(Date.now() / 60000);
    for (const { id } of await this.notifications.pendingEmails()) {
      await queue.add(
        "notification.deliver",
        { notificationId: id },
        {
          ...jobOptions,
          jobId: "notification-retry-" + id + "-" + retryPeriod,
        },
      );
    }
    await this.database.withContactsTransaction(
      (tx) => tx.$executeRaw`
      DELETE FROM public.contact_outbox WHERE id IN (
        SELECT id FROM public.contact_outbox WHERE processed_at < clock_timestamp() -
          make_interval(hours => ${this.config.OUTBOX_RETENTION_HOURS}::int)
        ORDER BY processed_at LIMIT 500
      )
    `,
    );
  }

  deliver(notificationId: string) {
    return this.notifications.deliver(notificationId);
  }
}
