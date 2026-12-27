import type { Page } from "../../http-pagination";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { loadConfig } from "../../config";
import type { Prisma, OpeningStatus } from "../../generated/prisma/client";
import { normalizeSkill } from "../profiles/profile-input";
import { ProfilesService } from "../profiles/profiles.service";
import { RecruitersService } from "../recruiters/recruiters.service";
import { type OpeningInput, publishProblems } from "./opening-input";

type Tx = Prisma.TransactionClient;
const include = {
  requirements: {
    include: { skill: { select: { name: true, slug: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
} satisfies Prisma.OpeningInclude;
type Opening = Prisma.OpeningGetPayload<{ include: typeof include }>;

function view(row: Opening) {
  return {
    id: row.id,
    title: row.title,
    type: row.type,
    first30Days: row.first30Days,
    description: row.description,
    location: row.location,
    remote: row.remote,
    duration: row.duration,
    payMin: row.payMin?.toNumber() ?? null,
    payMax: row.payMax?.toNumber() ?? null,
    payCurrency: row.payCurrency,
    payPeriod: row.payPeriod,
    payIsZero: row.payIsZero,
    eligibleGraduationYears: row.eligibleGraduationYears,
    eligibleDepartments: row.eligibleDepartments,
    responseDeadlineDays: row.responseDeadlineDays,
    closesAt: row.closesAt,
    status: row.status,
    blindFirst: row.blindFirst,
    requirements: row.requirements.map(({ skill, kind, proofExpected }) => ({
      skill: skill.name,
      kind,
      proofExpected,
    })),
  };
}

@Injectable()
export class OpeningsService {
  async exportOwnOpenings(tx: Tx, page: Page) {
    return (
      await tx.opening.findMany({
        ...page.prisma,
        include,
        orderBy: { id: "asc" },
      })
    ).map(view);
  }

  activeOwnedIds(tx: Tx) {
    return tx.opening.findMany({
      where: { status: { in: ["published", "paused"] } },
      select: { id: true },
      orderBy: { id: "asc" },
    });
  }
  private readonly config = loadConfig();

  constructor(
    private readonly recruiters: RecruitersService,
    private readonly profiles: ProfilesService,
  ) {}

  private async requireOpeningAccess(tx: Tx, userId: string) {
    const recruiter = await this.recruiters.requireApproval(tx, userId);
    if (recruiter.organization.status !== "active")
      throw new ForbiddenException("An active organization is required");
    return recruiter;
  }

  async list(tx: Tx, page: Page, recruiterUserId?: string) {
    if (recruiterUserId) await this.requireOpeningAccess(tx, recruiterUserId);
    return page
      .finish(
        await tx.opening.findMany({
          ...page.prisma,
          include,
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        }),
      )
      .map(view);
  }

  async get(tx: Tx, id: string, recruiterUserId?: string) {
    if (recruiterUserId) await this.requireOpeningAccess(tx, recruiterUserId);
    return view(await this.find(tx, id));
  }

  async matchingOpening(tx: Tx, id: string, recruiterUserId?: string) {
    if (recruiterUserId) await this.requireOpeningAccess(tx, recruiterUserId);
    return tx.opening.findUnique({ where: { id }, include });
  }

  async lockOpenForApplication(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock_shared(hashtextextended('opening-apply:' || ${id}::uuid::text, 0))`;
    return this.matchingOpening(tx, id);
  }

  matchingOpenings(tx: Tx) {
    return tx.opening.findMany({
      select: {
        id: true,
        eligibleDepartments: true,
        eligibleGraduationYears: true,
      },
    });
  }

  matchingCards(tx: Tx, ids: string[]) {
    return tx.opening
      .findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          title: true,
          first30Days: true,
          type: true,
          remote: true,
          location: true,
          payMin: true,
          payMax: true,
          payCurrency: true,
          payPeriod: true,
          payIsZero: true,
        },
      })
      .then((rows) =>
        rows.map((row) => ({
          ...row,
          payMin: row.payMin?.toNumber() ?? null,
          payMax: row.payMax?.toNumber() ?? null,
        })),
      );
  }

  private async find(tx: Tx, id: string) {
    const opening = await tx.opening.findUnique({ where: { id }, include });
    if (!opening) throw new NotFoundException("Opening not found");
    return opening;
  }

  private async lock(tx: Tx, userId: string, id: string) {
    await this.requireOpeningAccess(tx, userId);
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended('opening-apply:' || ${id}::uuid::text, 0))`;
    const [row] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM public.openings WHERE id = ${id}::uuid FOR UPDATE`;
    if (!row) throw new NotFoundException("Opening not found");
    return this.find(tx, id);
  }

  private async audit(tx: Tx, actorUserId: string, id: string, action: string) {
    await tx.auditLog.createMany({
      data: { actorUserId, resourceType: "opening", resourceId: id, action },
    });
  }

  async save(tx: Tx, userId: string, input: OpeningInput, id?: string) {
    const { requirements, closesAt, ...fields } = input;
    const data = {
      ...fields,
      closesAt: closesAt ? new Date(closesAt) : null,
      eligibleGraduationYears: [...new Set(fields.eligibleGraduationYears)],
      eligibleDepartments: [
        ...new Set(
          fields.eligibleDepartments.map((item) => item.toLowerCase()),
        ),
      ],
    };

    let openingId;
    if (id) {
      const previous = await this.lock(tx, userId, id);
      if (previous.status !== "draft" && previous.status !== "paused")
        throw new ConflictException(
          "Pause a published opening before editing it. Closed and filled openings are read-only.",
        );
      await tx.opening.update({ where: { id }, data });
      await tx.openingRequirement.deleteMany({ where: { openingId: id } });
      openingId = id;
    } else {
      const recruiter = await this.requireOpeningAccess(tx, userId);
      const opening = await tx.opening.create({
        data: {
          ...data,
          recruiterId: recruiter.id,
          organizationId: recruiter.organizationId,
        },
      });
      openingId = opening.id;
    }

    if (requirements.length) {
      const skills = await this.profiles.resolveSkills(
        tx,
        requirements.map((item) => item.skill),
      );
      if (new Set(skills.values()).size !== requirements.length)
        throw new BadRequestException("Use each canonical skill only once");
      await tx.openingRequirement.createMany({
        data: requirements.map(({ skill, kind, proofExpected }) => ({
          openingId,
          skillId: skills.get(normalizeSkill(skill).slug)!,
          kind,
          proofExpected,
        })),
      });
    }
    await this.audit(
      tx,
      userId,
      openingId,
      id ? "opening_updated" : "opening_created",
    );
    return view(await this.find(tx, openingId));
  }

  async transition(
    tx: Tx,
    userId: string,
    id: string,
    action: "publish" | "pause" | "close" | "fill",
  ) {
    const opening = await this.lock(tx, userId, id);
    const source: Record<typeof action, OpeningStatus[]> = {
      publish: ["draft", "paused"],
      pause: ["published"],
      close: ["published", "paused"],
      fill: ["published", "paused"],
    };
    if (!source[action].includes(opening.status))
      throw new ConflictException(
        "This opening cannot be changed from its current status.",
      );
    if (action === "publish") {
      const problems = publishProblems(
        {
          ...view(opening),
          closesAt: opening.closesAt,
        },
        this.config.OPENING_MAX_RESPONSE_DEADLINE_DAYS,
        new Date(),
      );
      if (problems.length) throw new BadRequestException(problems.join(" "));
    }
    const status = {
      publish: "published",
      pause: "paused",
      close: "closed",
      fill: "filled",
    } as const;
    const row = await tx.opening.update({
      where: { id },
      data: { status: status[action] },
      include,
    });
    await this.audit(tx, userId, id, "opening_" + status[action]);
    return view(row);
  }

  async remove(tx: Tx, userId: string, id: string) {
    const opening = await this.lock(tx, userId, id);
    if (opening.status !== "draft")
      throw new ConflictException(
        "Only drafts can be deleted. Close an opening to archive it.",
      );
    await tx.opening.delete({ where: { id } });
    await this.audit(tx, userId, id, "opening_deleted");
  }
}
