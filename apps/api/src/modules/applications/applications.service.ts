import type { Page } from "../../http-pagination";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { z } from "zod";
import { loadConfig } from "../../config";
import { Prisma } from "../../generated/prisma/client";
import { OpeningsService } from "../openings/openings.service";
import { ProfilesService } from "../profiles/profiles.service";
import { MatchingService } from "../matching/matching.service";
import { breakdownSchema } from "../matching/matching-contract";
import { eligibility } from "../matching/scoring";
import { contactConsentText } from "../contacts/contact-contract";
import {
  consent,
  openStates,
  projectSnapshot,
  requirementSummary,
  type reviewInput,
  type submitInput,
} from "./application-contract";
import {
  isOpen,
  isOverdue,
  reviewActions,
  validateAttachedProof,
} from "./application-rules";

type Tx = Prisma.TransactionClient;
const include = {
  details: true,
  proofs: { orderBy: [{ requirementId: "asc" }, { id: "asc" }] },
} satisfies Prisma.ApplicationInclude;
type ApplicationRow = Prisma.ApplicationGetPayload<{ include: typeof include }>;
const dayMs = 86400000;

async function clock(tx: Tx) {
  const [row] = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp() AS now`;
  return row.now;
}

type ApplicationSummary = Pick<
  ApplicationRow,
  | "id"
  | "openingId"
  | "openingTitle"
  | "state"
  | "submittedAt"
  | "deadlineAt"
  | "respondedAt"
  | "declineReason"
  | "declineNote"
  | "noticeAt"
  | "systemReason"
  | "score"
  | "scoreVersion"
  | "attachedCoverage"
  | "requirementSummary"
>;

function view(row: ApplicationSummary, now: Date) {
  return {
    id: row.id,
    openingId: row.openingId,
    openingTitle: row.openingTitle,
    state: row.state,
    submittedAt: row.submittedAt,
    deadlineAt: row.deadlineAt,
    respondedAt: row.respondedAt,
    declineReason: row.declineReason,
    declineNote: row.declineNote,
    overdue: isOverdue(row, now),
    notice:
      row.noticeAt && row.systemReason
        ? { at: row.noticeAt, reason: row.systemReason }
        : null,
    score: row.score / 100,
    scoreVersion: row.scoreVersion,
    attachedCoverage: row.attachedCoverage / 100,
    requirements: requirementSummary.parse(row.requirementSummary),
  };
}

function forStudent(row: ApplicationRow, now: Date) {
  return {
    ...view(row, now),
    note: row.details?.note ?? null,
    consentAt: row.consentAt,
    consentVersion: row.consentVersion,
    consentText: row.consentText,
    matchBreakdown: row.details
      ? breakdownSchema.parse(row.details.matchBreakdown)
      : [],
  };
}

@Injectable()
export class ApplicationsService {
  exportStudentApplications(tx: Tx, page: Page) {
    return tx.application.findMany({
      ...page.prisma,
      select: {
        id: true,
        openingId: true,
        openingTitle: true,
        submittedAt: true,
        state: true,
        consentAt: true,
        consentText: true,
        consentVersion: true,
        requirementSummary: true,
        details: { select: { note: true, matchBreakdown: true } },
        proofs: {
          select: {
            projectId: true,
            requirementId: true,
            projectSnapshot: true,
            projectChanged: true,
          },
        },
      },
      orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
    });
  }
  private readonly config = loadConfig();

  constructor(
    private readonly openings: OpeningsService,
    private readonly profiles: ProfilesService,
    private readonly matching: MatchingService,
  ) {}

  private async source(
    tx: Tx,
    userId: string,
    openingId: string,
    projectIds?: string[],
  ) {
    const opening = projectIds
      ? await this.openings.lockOpenForApplication(tx, openingId)
      : await this.openings.matchingOpening(tx, openingId);
    if (
      !opening ||
      opening.status !== "published" ||
      !opening.responseDeadlineDays
    )
      throw new NotFoundException(
        "This opening is no longer accepting applications.",
      );
    // Project writers lock the project before updating its profile revision.
    if (projectIds)
      await this.profiles.lockApplicationProjects(tx, userId, projectIds);
    const identity = projectIds
      ? await this.profiles.lockApplicationProfile(tx, userId)
      : await this.profiles.matchingProfile(tx, { userId });
    const profile = identity
      ? await this.profiles.matchingEvidence(tx, identity.id)
      : null;
    const eligibilityState = eligibility(opening, profile);
    if (eligibilityState === "ineligible")
      throw new NotFoundException("Opening not found.");
    const ready =
      eligibilityState === "eligible" &&
      profile &&
      profile.college.status === "active";
    return { opening, profile: ready ? profile : null };
  }

  private openCount(tx: Tx, profileId: string) {
    return tx.application.count({
      where: { studentProfileId: profileId, state: { in: [...openStates] } },
    });
  }

  async options(tx: Tx, userId: string, openingId: string) {
    const { opening, profile } = await this.source(tx, userId, openingId);
    const existing = profile
      ? await tx.application.findUnique({
          where: {
            openingId_studentProfileId: {
              openingId,
              studentProfileId: profile.id,
            },
          },
          select: { id: true },
        })
      : null;
    const rating =
      profile && !existing
        ? await this.matching.applicationRating(tx, opening, profile)
        : null;
    return {
      openingId,
      title: opening.title,
      blindFirst: opening.blindFirst,
      completeProfile: !!profile,
      openLimit: this.config.APPLICATION_OPEN_LIMIT,
      openCount: profile ? await this.openCount(tx, profile.id) : 0,
      minimumCoverage: this.config.APPLICATION_MIN_MUST_COVERAGE * 100,
      existingId: existing?.id ?? null,
      consent,
      contactConsentText,
      requirements: (rating?.breakdown ?? []).map(
        ({ requirementId, skill, kind, status, evidence }) => ({
          requirementId,
          skill,
          kind,
          status,
          evidence,
          proofExpected:
            opening.requirements.find(({ id }) => id === requirementId)
              ?.proofExpected ?? "",
        }),
      ),
    };
  }

  async submit(
    tx: Tx,
    userId: string,
    openingId: string,
    input: z.infer<typeof submitInput>,
  ) {
    const projectIds = [
      ...new Set(input.proofs.map(({ projectId }) => projectId)),
    ];
    if (projectIds.length > 3)
      throw new BadRequestException(
        "Choose between one and three published projects.",
      );
    const { opening, profile } = await this.source(
      tx,
      userId,
      openingId,
      projectIds,
    );
    if (!profile)
      throw new BadRequestException(
        "Complete your profile with your department and graduation year.",
      );
    const key = { openingId, studentProfileId: profile.id };
    const existing = await tx.application.findUnique({
      where: { openingId_studentProfileId: key },
      select: { id: true },
    });
    if (existing)
      throw new ConflictException("You have already applied to this opening.");
    if (
      (await this.openCount(tx, profile.id)) >=
      this.config.APPLICATION_OPEN_LIMIT
    )
      throw new ConflictException(
        "You have reached your limit of open applications.",
      );

    const rating = await this.matching.applicationRating(tx, opening, profile);
    const validated = validateAttachedProof(
      rating.breakdown,
      input.proofs,
      this.config.APPLICATION_MIN_MUST_COVERAGE,
    );
    if ("error" in validated) throw new BadRequestException(validated.error);
    const byRequirement = new Map(
      opening.requirements.map((item) => [item.id, item]),
    );
    const byProject = new Map(profile.projects.map((item) => [item.id, item]));
    const byRating = new Map(
      rating.breakdown.map((item) => [item.requirementId, item]),
    );
    const matchBreakdown = rating.breakdown.map((item) => ({
      ...item,
      evidence: item.evidence.filter(({ projectId }) =>
        input.proofs.some(
          (proof) =>
            proof.projectId === projectId &&
            proof.requirementId === item.requirementId,
        ),
      ),
    }));
    const summary = rating.breakdown.map(({ requirementId, skill, kind }) => ({
      requirementId,
      skill,
      kind,
      proofExpected: byRequirement.get(requirementId)?.proofExpected ?? "",
      attachedCount: validated.count.get(requirementId) ?? 0,
    }));
    const now = await clock(tx);
    if (opening.closesAt && opening.closesAt <= now)
      throw new ConflictException(
        "This opening is no longer accepting applications.",
      );
    const { id } = await tx.application.create({
      data: {
        ...key,
        collegeId: profile.collegeId,
        openingTitle: opening.title,
        blindFirst: opening.blindFirst,
        consentVersion: consent.version,
        consentText: consent.text,
        consentAt: now,
        submittedAt: now,
        deadlineAt: new Date(
          now.getTime() + opening.responseDeadlineDays! * dayMs,
        ),
        scoreVersion: this.matching.version,
        score: rating.score,
        attachedCoverage: validated.coverage,
        requirementSummary: summary,
      },
      select: { id: true },
    });
    await tx.applicationDetails.createMany({
      data: {
        applicationId: id,
        collegeId: profile.collegeId,
        note: input.note || null,
        handle: profile.handle,
        collegeName: profile.college.name,
        matchBreakdown,
      },
    });
    await tx.applicationProof.createMany({
      data: input.proofs.map(({ projectId, requirementId }) => {
        const project = byProject.get(projectId)!;
        const proof = byRating
          .get(requirementId)
          ?.evidence.find((item) => item.projectId === projectId);
        return {
          applicationId: id,
          collegeId: profile.collegeId,
          projectId,
          requirementId,
          projectSnapshot: {
            title: project.title,
            summary: project.description,
            links: proof?.links ?? [],
          },
        };
      }),
    });
    return { id, state: "submitted" as const };
  }

  async mine(
    tx: Tx,
    page: Page,
    readNotices: (
      ids: string[],
    ) => Promise<
      ReadonlyMap<string, NonNullable<ReturnType<typeof view>["notice"]>>
    >,
  ) {
    const rows = page.finish(
      await tx.application.findMany({
        ...page.prisma,
        include: { ...include, proofs: false },
        orderBy: [{ submittedAt: "desc" }, { id: "asc" }],
      }),
    );
    const now = await clock(tx);
    const notices = await readNotices(rows.map((row) => row.id));
    return rows.map((row) => ({
      ...forStudent({ ...row, proofs: [] }, now),
      notice: notices.get(row.id) ?? null,
    }));
  }

  async lockForContact(tx: Tx, id: string, reviewerOpeningId?: string) {
    await tx.$queryRaw`SELECT id FROM public.applications WHERE id = ${id}::uuid FOR UPDATE`;
    if (reviewerOpeningId) {
      const [applicant] = await tx.$queryRaw<{ visible: boolean }[]>`
        SELECT scoutly_context.recruiter_can_read_applicant(${id}::uuid) AS visible
      `;
      if (!applicant.visible) return null;
    }
    return tx.application.findUnique({
      where: { id, openingId: reviewerOpeningId },
      select: { id: true, openingId: true, state: true },
    });
  }

  lockOpenForClosure(tx: Tx, openingId: string) {
    return tx.$queryRaw<{ id: string; state: (typeof openStates)[number] }[]>`
      SELECT id, state::text FROM public.applications WHERE opening_id = ${openingId}::uuid
        AND state IN ('submitted','shortlisted','invited') ORDER BY id FOR UPDATE
    `;
  }

  async resolveInvite(
    tx: Tx,
    id: string,
    state: "connected" | "withdrawn" | "expired",
  ) {
    const change = await tx.application.updateMany({
      where: { id, state: "invited" },
      data:
        state === "expired"
          ? { state, systemReason: "invite_expired", noticeAt: await clock(tx) }
          : { state },
    });
    if (!change.count)
      throw new ConflictException(
        "This application invitation has already been resolved.",
      );
  }

  async expireForOpening(
    tx: Tx,
    id: string,
    reason: "opening_closed" | "opening_filled",
  ) {
    const change = await tx.application.updateMany({
      where: { id, state: { in: [...openStates] } },
      data: {
        state: "expired",
        systemReason: reason,
        noticeAt: await clock(tx),
      },
    });
    return change.count !== 0;
  }

  private async lock(tx: Tx, id: string, openingId?: string) {
    const where = { id, ...(openingId ? { openingId } : {}) };
    const [row] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM public.applications WHERE id = ${id}::uuid FOR UPDATE
    `;
    const application = await tx.application.findFirst({
      where,
      select: {
        state: true,
        deadlineAt: true,
        blindFirst: true,
        shortlistedAt: true,
        respondedAt: true,
      },
    });
    if (!application) throw new NotFoundException("Application not found.");
    if (!row || !isOpen(application.state))
      throw new ConflictException("This application is already closed.");
    return application;
  }

  async withdraw(tx: Tx, id: string) {
    const row = await this.lock(tx, id);
    if (isOverdue(row, await clock(tx)))
      throw new ConflictException("The response window has ended.");
    return tx.application.update({
      where: { id },
      data: { state: "withdrawn" },
      select: { id: true, state: true },
    });
  }

  async review(
    tx: Tx,
    userId: string,
    openingId: string,
    id: string,
    input: z.infer<typeof reviewInput>,
  ) {
    const opening = await this.openings.matchingOpening(tx, openingId, userId);
    if (!opening) throw new NotFoundException("Opening not found.");
    const row = await this.lock(tx, id, openingId);
    const now = await clock(tx);
    if (
      !reviewActions(
        row.state,
        row.blindFirst || opening.blindFirst,
        !!row.shortlistedAt,
        isOverdue(row, now),
      ).includes(input.action)
    )
      throw new ConflictException(
        "That action is unavailable for this application.",
      );
    const data: Prisma.ApplicationUpdateInput = {
      respondedAt: row.respondedAt ?? now,
    };
    if (input.action === "shortlist") {
      data.state = "shortlisted";
      data.shortlistedAt = now;
    } else if (input.action === "invite") {
      data.state = "invited";
    } else {
      data.state = "declined";
      data.declineReason = input.reason;
      data.declineNote = input.note || null;
    }
    return tx.application.update({
      where: { id },
      data,
      select: { id: true, state: true },
    });
  }

  async recruiterList(tx: Tx, userId: string, openingId: string, page: Page) {
    const opening = await this.openings.matchingOpening(tx, openingId, userId);
    if (!opening) throw new NotFoundException("Opening not found.");
    const after = page.after?.id;
    const candidates = page.finish(
      await tx.$queryRaw<{ id: string }[]>`
      SELECT a.id FROM public.applications a WHERE a.opening_id = ${openingId}::uuid
        AND scoutly_context.recruiter_can_read_applicant(a.id)
        ${
          after
            ? Prisma.sql`AND (-a.score, a.id) > (
          SELECT -previous.score, previous.id FROM public.applications previous
          WHERE previous.id = ${after}::uuid AND previous.opening_id = a.opening_id
        )`
            : Prisma.empty
        }
      ORDER BY a.score DESC, a.id LIMIT ${page.take}
    `,
    );
    const rows = await tx.$queryRaw<
      (ApplicationSummary & {
        masked: boolean;
        handle: string | null;
        college: string | null;
        note: string | null;
        proofs: {
          id: string;
          requirementId: string;
          changed: boolean;
          project: z.infer<typeof projectSnapshot>;
        }[];
        blindFirst: boolean;
        shortlistedAt: Date | null;
        evidenceChanged: boolean;
      })[]
    >`
      SELECT a.id, a.opening_id AS "openingId", a.opening_title AS "openingTitle",
        a.state, a.submitted_at AS "submittedAt", a.deadline_at AS "deadlineAt",
        a.responded_at AS "respondedAt", a.decline_reason AS "declineReason",
        a.decline_note AS "declineNote", a.notice_at AS "noticeAt", a.system_reason AS "systemReason",
        a.score, a.score_version AS "scoreVersion", a.attached_coverage AS "attachedCoverage",
        a.requirement_summary AS "requirementSummary", a.blind_first AS "blindFirst",
        a.shortlisted_at AS "shortlistedAt", a.evidence_changed AS "evidenceChanged",
        evidence.masked, evidence.handle, evidence.college, evidence.note, evidence.proofs
      FROM public.applications a
      CROSS JOIN LATERAL scoutly_context.recruiter_application_evidence(a.id) evidence
      WHERE a.opening_id = ${openingId}::uuid AND a.id = ANY(${candidates.map(({ id }) => id)}::uuid[])
      ORDER BY a.score DESC, a.id
    `;
    const now = await clock(tx);
    const [rate] = await tx.$queryRaw<{ onTime: number; measured: number }[]>`
      SELECT count(*) FILTER (WHERE responded_at < deadline_at)::int AS "onTime",
        count(*)::int AS measured
      FROM public.applications WHERE opening_id = ${openingId}::uuid
        AND scoutly_context.recruiter_can_read_applicant(id)
        AND system_reason IS DISTINCT FROM 'opening_closed'
        AND system_reason IS DISTINCT FROM 'opening_filled'
        AND (responded_at IS NOT NULL OR (state <> 'withdrawn' AND deadline_at <= ${now}))
    `;
    return {
      title: opening.title,
      responseRate: {
        ...rate,
        percent: rate.measured
          ? Math.round((100 * rate.onTime) / rate.measured)
          : null,
      },
      applications: rows.map((row) => ({
        ...view(row, now),
        masked: row.masked,
        handle: row.handle,
        college: row.college,
        note: row.note,
        evidenceChanged: row.evidenceChanged,
        proofs: row.proofs,
        allowedActions: reviewActions(
          row.state,
          row.blindFirst || opening.blindFirst,
          !!row.shortlistedAt,
          isOverdue(row, now),
        ),
      })),
    };
  }
}
