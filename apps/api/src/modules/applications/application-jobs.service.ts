import { Injectable } from "@nestjs/common";
import type { Queue } from "bullmq";
import { DatabaseService } from "../../database/database.service";
import { NotificationsService } from "../notifications/notifications.service";

type Deadline = { applicationId: string };
const batchSize = 100;

@Injectable()
export class ApplicationJobsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  expire({ applicationId }: Deadline) {
    return this.database.withApplicationsTransaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
      UPDATE public.applications
      SET state = 'expired', system_reason = 'deadline', notice_at = clock_timestamp()
      WHERE id = ${applicationId}::uuid AND state = 'submitted' AND deadline_at <= clock_timestamp()
      RETURNING id
    `;
      for (const { id } of rows)
        await this.notifications.applicationNotice(tx, id, "deadline");
      return rows.length;
    });
  }

  async sweep(queue: Queue) {
    await this.database.withApplicationsTransaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
      WITH due AS (
        SELECT id FROM public.applications
        WHERE state = 'submitted' AND deadline_at <= clock_timestamp()
        ORDER BY deadline_at, id LIMIT ${batchSize} FOR UPDATE SKIP LOCKED
      )
      UPDATE public.applications a
      SET state = 'expired', system_reason = 'deadline', notice_at = clock_timestamp()
      FROM due WHERE a.id = due.id AND a.state = 'submitted'
      RETURNING a.id
    `;
      for (const { id } of rows)
        await this.notifications.applicationNotice(tx, id, "deadline");
    });
    const pending = await this.database.withApplicationsTransaction((tx) =>
      tx.application.findMany({
        where: { state: "submitted", deadlineQueuedAt: null },
        select: { id: true, deadlineAt: true },
        orderBy: [{ deadlineAt: "asc" }, { id: "asc" }],
        take: batchSize,
      }),
    );
    for (const { id: applicationId, deadlineAt } of pending) {
      await queue.add(
        "application.expire",
        { applicationId } satisfies Deadline,
        {
          jobId: "application-deadline-" + applicationId,
          delay: Math.max(0, deadlineAt.getTime() - Date.now()),
          attempts: 5,
          backoff: { type: "exponential", delay: 1000 },
          removeOnComplete: true,
          removeOnFail: 50,
        },
      );
      await this.database.withApplicationsTransaction((tx) =>
        tx.application.updateMany({
          where: {
            id: applicationId,
            deadlineQueuedAt: null,
            state: "submitted",
          },
          data: { deadlineQueuedAt: new Date() },
        }),
      );
    }
  }
}
