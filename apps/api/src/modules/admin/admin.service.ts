import type { Page } from "../../http-pagination";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import { AuthService } from "../auth/auth.service";
import { RecruitersService } from "../recruiters/recruiters.service";
import { AdminMailService } from "./admin-mail.service";

type Tx = Prisma.TransactionClient;
const collegeFields = {
  id: true,
  name: true,
  slug: true,
  emailDomains: true,
  recruiterDiscoveryOptIn: true,
  status: true,
} as const;

@Injectable()
export class AdminService {
  constructor(
    private readonly recruiters: RecruitersService,
    private readonly auth: AuthService,
    private readonly mail: AdminMailService,
  ) {}

  queue(tx: Tx, page: Page) {
    return this.recruiters.queue(tx, page);
  }
  async colleges(tx: Tx, page: Page) {
    return page.finish(
      await tx.college.findMany({
        ...page.prisma,
        select: collegeFields,
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
    );
  }
  users(tx: Tx, email: string) {
    return this.auth.listManagedUsers(tx, email);
  }

  private async audit(
    tx: Tx,
    actorUserId: string,
    action: string,
    resourceType: string,
    resourceId: string,
    collegeId?: string,
  ) {
    return tx.auditLog.create({
      data: { actorUserId, action, resourceType, resourceId, collegeId },
      select: { id: true },
    });
  }

  async review(
    tx: Tx,
    actor: string,
    id: string,
    decision: "approved" | "rejected",
    reason: string,
  ) {
    const userId = await this.recruiters.decide(tx, id, decision, reason);
    const audit = await this.audit(
      tx,
      actor,
      "recruiter_" + decision,
      "user",
      userId,
    );
    await this.mail.enqueue(actor, audit.id);
    return { approvalStatus: decision };
  }

  async createCollege(
    tx: Tx,
    actor: string,
    data: { name: string; slug: string; emailDomains: string[] },
  ) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended('admin-colleges', 0))`;
    if (
      await tx.college.findFirst({
        where: {
          OR: [
            { slug: data.slug },
            { emailDomains: { hasSome: data.emailDomains } },
          ],
        },
      })
    )
      throw new ConflictException(
        "A college already uses that slug or email domain",
      );
    const college = await tx.college.create({ data, select: collegeFields });
    await this.audit(
      tx,
      actor,
      "college_created",
      "college",
      college.id,
      college.id,
    );
    return college;
  }

  async setDiscovery(tx: Tx, actor: string, id: string, optedIn: boolean) {
    const result = await tx.college.updateMany({
      where: { id, recruiterDiscoveryOptIn: { not: optedIn } },
      data: { recruiterDiscoveryOptIn: optedIn },
    });
    const college = await tx.college.findUnique({
      where: { id },
      select: collegeFields,
    });
    if (!college) throw new NotFoundException("College not found");
    if (result.count)
      await this.audit(
        tx,
        actor,
        optedIn ? "college_discovery_enabled" : "college_discovery_disabled",
        "college",
        id,
        id,
      );
    return college;
  }

  async invite(tx: Tx, actor: string, collegeId: string, email: string) {
    const college = await tx.college.findUnique({
      where: { id: collegeId, status: "active" },
      select: { emailDomains: true },
    });
    if (!college) throw new NotFoundException("College not found");
    const domain = email.split("@").at(-1)!;
    if (
      !college.emailDomains.some(
        (value) => domain === value || domain.endsWith("." + value),
      )
    )
      throw new BadRequestException("Use an email from this college");
    let userId: string;
    try {
      userId = await this.auth.provisionCollegeAdmin(tx, collegeId, email);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        throw new ConflictException("An account already uses this email");
      throw error;
    }
    const audit = await this.audit(
      tx,
      actor,
      "college_admin_invited",
      "user",
      userId,
      collegeId,
    );
    await this.mail.enqueue(actor, audit.id);
    return { userId };
  }

  async suspend(tx: Tx, actor: string, id: string) {
    if (actor === id)
      throw new BadRequestException("You cannot suspend your own account");
    const user = await this.auth.suspendManagedUser(tx, id);
    if (!user) throw new NotFoundException("User not found");
    if (user.changed)
      await this.audit(
        tx,
        actor,
        "user_suspended",
        "user",
        id,
        user.collegeId ?? undefined,
      );
    return { status: "suspended" };
  }
}
