import type { Page } from "../../http-pagination";
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { loadConfig } from "../../config";
import { Prisma } from "../../generated/prisma/client";
import { ProfilesService } from "../profiles/profiles.service";

type Tx = Prisma.TransactionClient;
type Company = { name: string; website: string; hiringFor: string };
const companyFields = {
  id: true,
  name: true,
  website: true,
  hiringFor: true,
  ownerUserId: true,
} as const;

@Injectable()
export class RecruitersService {
  private readonly config = loadConfig();
  constructor(private readonly profiles: ProfilesService) {}

  private async find(tx: Tx, userId: string) {
    const recruiter = await tx.recruiter.findUnique({
      where: { userId },
      include: { organization: { select: companyFields } },
    });
    if (!recruiter) throw new ForbiddenException("Recruiter account required");
    return recruiter;
  }

  async onboarding(tx: Tx, userId: string) {
    const recruiter = await this.find(tx, userId);
    const [row] = await tx.$queryRaw<{ domain: string | null }[]>`
      SELECT scoutly_context.recruiter_domain() AS domain
    `;
    const available = row?.domain
      ? await tx.organization.findUnique({
          where: { domain: row.domain, status: "active" },
          select: { id: true, name: true },
        })
      : null;
    const { ownerUserId, ...organization } = recruiter.organization;
    const editable = recruiter.approvalStatus !== "approved";
    return {
      approvalStatus: recruiter.approvalStatus,
      submitted: recruiter.submittedAt !== null,
      reviewReason: recruiter.reviewReason,
      organization,
      editable,
      canEditCompany: editable && (!ownerUserId || ownerUserId === userId),
      joinableOrganization:
        editable && available?.id !== organization.id ? available : null,
    };
  }

  async submit(
    tx: Tx,
    userId: string,
    company: Company | { joinOrganizationId: string },
  ) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"recruiter:" + userId}, 0))`;
    const recruiter = await this.find(tx, userId);
    if (recruiter.approvalStatus === "approved")
      throw new ConflictException("This account is already approved");
    const [row] = await tx.$queryRaw<
      { domain: string | null }[]
    >`SELECT scoutly_context.recruiter_domain() AS domain`;
    if (!row?.domain)
      throw new ForbiddenException("Verify your company email first");

    let organizationId = recruiter.organizationId;
    if ("joinOrganizationId" in company) {
      const organization = await tx.organization.findFirst({
        where: {
          id: company.joinOrganizationId,
          domain: row.domain,
          status: "active",
          website: { not: null },
          hiringFor: { not: null },
        },
        select: { id: true },
      });
      if (!organization) throw new NotFoundException("Organization not found");
      organizationId = organization.id;
    } else {
      if (
        recruiter.organization.ownerUserId &&
        recruiter.organization.ownerUserId !== userId
      )
        throw new ForbiddenException(
          "Only the organization owner can edit the company profile",
        );
      try {
        await tx.organization.update({
          where: { id: recruiter.organizationId },
          data: { ...company, domain: row.domain, ownerUserId: userId },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        )
          throw new ConflictException(
            "An organization already exists for this company email domain. Join it from onboarding.",
          );
        throw error;
      }
    }

    const changed = await tx.recruiter.updateMany({
      where: { id: recruiter.id, approvalStatus: { not: "approved" } },
      data: {
        organizationId,
        approvalStatus: "pending",
        submittedAt: new Date(),
        reviewReason: null,
      },
    });
    if (!changed.count)
      throw new ConflictException("The recruiter review status changed");
    await tx.auditLog.createMany({
      data: {
        actorUserId: userId,
        action: "recruiter_submit",
        resourceType: "recruiter",
        resourceId: recruiter.id,
      },
    });
    return this.onboarding(tx, userId);
  }

  async requireApproval(tx: Tx, userId: string) {
    const recruiter = await tx.recruiter.findUnique({
      where: { userId },
      select: {
        id: true,
        organizationId: true,
        approvalStatus: true,
        organization: { select: { status: true } },
      },
    });
    if (recruiter?.approvalStatus !== "approved")
      throw new ForbiddenException("Recruiter approval required");
    return recruiter;
  }

  async visibleStudent(tx: Tx, recruiterId: string, handle: string) {
    await this.requireApproval(tx, recruiterId);
    return this.profiles.recruiterProfile(
      tx,
      recruiterId,
      handle,
      this.config.RECRUITER_SCOPE === "opted_in",
    );
  }

  async queue(tx: Tx, page: Page) {
    return page.finish(
      await tx.recruiter.findMany({
        ...page.prisma,
        where: {
          approvalStatus: "pending",
          submittedAt: { not: null },
          user: { status: "active" },
        },
        select: {
          id: true,
          submittedAt: true,
          user: { select: { email: true } },
          organization: {
            select: { name: true, website: true, hiringFor: true },
          },
        },
        orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
      }),
    );
  }

  async decide(
    tx: Tx,
    id: string,
    decision: "approved" | "rejected",
    reason: string,
  ) {
    const recruiter = await tx.recruiter.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!recruiter) throw new NotFoundException("Recruiter not found");
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"recruiter:" + recruiter.userId}, 0))`;
    const updated = await tx.recruiter.updateMany({
      where: {
        id,
        approvalStatus: "pending",
        submittedAt: { not: null },
        user: { status: "active" },
      },
      data: { approvalStatus: decision, reviewReason: reason },
    });
    if (!updated.count)
      throw new ConflictException("This recruiter has no pending review");
    return recruiter.userId;
  }
}
