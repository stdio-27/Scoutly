import type { ExportPages } from "../privacy/export-pages";
import {
  afterId,
  afterTimestamp,
  timestampKey,
  type Page,
} from "../../http-pagination";
import { randomUUID } from "node:crypto";
import { Injectable, NotFoundException } from "@nestjs/common";
import type { z } from "zod";
import type { RequestContext } from "../../database/request-context";
import { Prisma } from "../../generated/prisma/client";
import { ContactsService } from "../contacts/contacts.service";
import { OpeningsService } from "../openings/openings.service";
import { ProfilesService } from "../profiles/profiles.service";
import { RecruitersService } from "../recruiters/recruiters.service";
import type { disposition, reportInput } from "./safety-contract";

type Tx = Prisma.TransactionClient;
@Injectable()
export class SafetyService {
  constructor(
    private readonly contacts: ContactsService,
    private readonly openings: OpeningsService,
    private readonly profiles: ProfilesService,
    private readonly recruiters: RecruitersService,
  ) {}

  async exportOwnSafety(tx: Tx, pages: ExportPages) {
    const reports = await pages.read(
      "safetyReports",
      (page) => tx.$queryRaw<({ id: string } & Record<string, unknown>)[]>`
      SELECT id,target_type AS "targetType",reason,notes,created_at AS "createdAt"
      FROM scoutly_context.export_my_safety_reports()
      WHERE ${afterId(page, Prisma.sql`id`)} ORDER BY id LIMIT ${page.take}
    `,
    );
    const blocks = await pages.read(
      "blocks",
      (page) => tx.$queryRaw<{ id: string; createdAt: Date }[]>`
      SELECT recruiter_user_id AS id, created_at AS "createdAt" FROM public.recruiter_blocks
      WHERE ${afterId(page, Prisma.sql`recruiter_user_id`)} ORDER BY recruiter_user_id LIMIT ${page.take}
    `,
    );
    return { reports, blocks: blocks.map(({ createdAt }) => ({ createdAt })) };
  }

  private async audit(
    tx: Tx,
    actor: RequestContext,
    action: string,
    type: string,
    id: string,
  ) {
    await tx.auditLog.createMany({
      data: {
        actorUserId: actor.userId,
        collegeId: actor.collegeId,
        action,
        resourceType: type,
        resourceId: id,
      },
    });
  }

  private async recruiterFromContact(
    tx: Tx,
    actor: RequestContext,
    contactId: string,
  ) {
    const contact = await this.contacts.find(tx, contactId);
    if (
      actor.role !== "student" ||
      contact.studentUserId !== actor.userId ||
      !contact.recruiterUserId
    )
      throw new NotFoundException("Recruiter not found.");
    return contact.recruiterUserId;
  }

  async block(tx: Tx, actor: RequestContext, contactId: string) {
    const recruiter = await this.recruiterFromContact(tx, actor, contactId);
    const created = await tx.$executeRaw`
      INSERT INTO public.recruiter_blocks (student_user_id,college_id,recruiter_user_id)
      VALUES (${actor.userId}::uuid,${actor.collegeId}::uuid,${recruiter}::uuid)
      ON CONFLICT (student_user_id,recruiter_user_id) DO NOTHING
    `;
    if (created)
      await this.audit(tx, actor, "recruiter_blocked", "recruiter", recruiter);
  }

  async report(
    tx: Tx,
    actor: RequestContext,
    input: z.infer<typeof reportInput>,
  ) {
    let target = input.reference;
    if (input.targetType === "recruiter")
      target = await this.recruiterFromContact(tx, actor, input.reference);
    if (input.targetType === "opening")
      await this.openings.get(
        tx,
        input.reference,
        actor.role === "recruiter" ? actor.userId : undefined,
      );
    if (input.targetType === "profile") {
      if (actor.role === "recruiter")
        await this.recruiters.visibleStudent(tx, actor.userId, input.reference);
      else await this.profiles.publicProfile(tx, input.reference);
    }
    const id = randomUUID();
    await tx.$executeRaw`
      INSERT INTO public.safety_reports(id,reporter_user_id,college_id,target_type,target_ref,reason,notes)
      VALUES (${id}::uuid,${actor.userId}::uuid,${actor.collegeId}::uuid,${input.targetType},${target},${input.reason},${input.notes})
    `;
    await this.audit(tx, actor, "safety_report_submitted", "safety_report", id);
  }

  async queue(tx: Tx, page: Page) {
    const rows = await tx.$queryRaw<
      ({ id: string; pageTimestamp: string } & Record<string, unknown>)[]
    >`
      SELECT id,target_type AS "targetType",target_ref AS target,reason,notes,created_at AS "createdAt", ${timestampKey(Prisma.sql`created_at`)}
      FROM public.safety_reports WHERE status='open' AND ${afterTimestamp(page, Prisma.sql`created_at`, Prisma.sql`id`, "asc")}
      ORDER BY created_at,id LIMIT ${page.take}
    `;
    return page
      .finish(rows)
      .map(({ id, targetType, target, reason, notes, createdAt }) => ({
        id,
        targetType,
        target,
        reason,
        notes,
        createdAt,
      }));
  }

  async resolve(
    tx: Tx,
    actor: RequestContext,
    id: string,
    input: z.infer<typeof disposition>,
  ) {
    const changed = await tx.$executeRaw`
      UPDATE public.safety_reports SET status=${input.status},resolved_at=clock_timestamp()
      WHERE id=${id}::uuid AND status='open'
    `;
    if (!changed) throw new NotFoundException("Open report not found.");
    await this.audit(
      tx,
      actor,
      "safety_report_" + input.status,
      "safety_report",
      id,
    );
  }
}
