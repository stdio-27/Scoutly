import type { ExportPages } from "../privacy/export-pages";
import {
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { loadConfig } from "../../config";
import { DatabaseService } from "../../database/database.service";
import {
  requestContextSchema,
  type RequestContext,
} from "../../database/request-context";
import type { Prisma } from "../../generated/prisma/client";
import { redisProtectionUnavailable } from "../../security/safe-redis";
import { ProfileDepartmentService } from "../profiles/profile-department.service";
import { emailDomain, type PolicyVersions } from "./auth-input";
import { AuthStore, type SignInIntent } from "./auth-store";
import { isCompanyDomain, suggestDepartment } from "./domain";
import { MailService } from "./mail.service";

const accessSeconds = 600;
const tokenIssuer = "scoutly";
const tokenAudience = "scoutly-web";
const jwtPayload = z.object({
  identity: requestContextSchema,
  sid: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly config = loadConfig();

  constructor(
    private readonly store: AuthStore,
    private readonly database: DatabaseService,
    private readonly mail: MailService,
    private readonly profiles: ProfileDepartmentService,
  ) {}

  async request(
    email: string,
    ip: string,
    intent: SignInIntent,
    ageDeclared: boolean,
  ) {
    const code = await this.store
      .issue(email, ip, intent, ageDeclared)
      .catch(redisProtectionUnavailable);
    if (
      !code ||
      (intent === "recruiter" && !isCompanyDomain(emailDomain(email)))
    )
      return;
    try {
      await this.mail.sendSignInCode(email, code);
    } catch {
      this.logger.warn("Sign-in email delivery failed");
    }
  }

  async verify(email: string, code: string, versions?: PolicyVersions) {
    if (versions) this.requireCurrentVersions(versions);
    return this.completeOtp(email, code, versions, true);
  }

  verifyForDataRights(email: string, code: string) {
    return this.completeOtp(email, code, undefined, false);
  }

  private async completeOtp(
    email: string,
    code: string,
    versions: PolicyVersions | undefined,
    recordConsent: boolean,
  ) {
    const challenge = await this.store
      .verify(email, code)
      .catch(redisProtectionUnavailable);
    if (
      !challenge ||
      (!recordConsent && challenge.intent !== "login") ||
      (challenge.intent === "recruiter" && !isCompanyDomain(emailDomain(email)))
    ) {
      throw new UnauthorizedException("Invalid or expired sign-in code");
    }
    const { intent, ageDeclared } = challenge;
    const match = await this.database.withRequestTransaction(
      null,
      async (tx) => {
        const [row] = await tx.$queryRaw<unknown[]>`
        SELECT user_id AS "userId", account_role::text AS role, tenant_id AS "collegeId"
        FROM scoutly_auth.complete_sign_in(${email}, ${intent}, ${ageDeclared})
      `;
        return requestContextSchema.safeParse(row);
      },
    );
    if (!match.success)
      throw new UnauthorizedException("Invalid or expired sign-in code");
    const identity = match.data;
    const current = this.policyVersions();
    if (
      recordConsent &&
      (versions || (current.terms === "1" && current.privacy === "1"))
    )
      await this.database.withRequestTransaction(identity, (tx) =>
        this.acceptPolicies(tx, identity, versions ?? current),
      );
    return this.sessionCookies(
      await this.store
        .createSession(identity)
        .catch(redisProtectionUnavailable),
    );
  }

  policyVersions() {
    return {
      terms: this.config.AUTH_TERMS_VERSION,
      privacy: this.config.AUTH_PRIVACY_VERSION,
    };
  }

  private requireCurrentVersions(versions: PolicyVersions) {
    const current = this.policyVersions();
    if (
      current.terms !== versions.terms ||
      current.privacy !== versions.privacy
    )
      throw new ConflictException(
        "Policies changed. Review the current versions and try again.",
      );
  }

  async policyStatus(tx: Prisma.TransactionClient, identity: RequestContext) {
    const versions = this.policyVersions();
    const accepted = await tx.consentRecord.count({
      where: {
        userId: identity.userId,
        OR: [
          { document: "terms", version: versions.terms },
          { document: "privacy", version: versions.privacy },
        ],
      },
    });
    return { versions, required: accepted !== 2 };
  }

  async acceptPolicies(
    tx: Prisma.TransactionClient,
    identity: RequestContext,
    versions: PolicyVersions,
  ) {
    this.requireCurrentVersions(versions);
    await tx.consentRecord.createMany({
      data: Object.entries(versions).map(([document, version]) => ({
        userId: identity.userId,
        collegeId: identity.collegeId,
        document,
        version,
      })),
      skipDuplicates: true,
    });
  }

  private sessionCookies(session: {
    id: string;
    refreshToken: string;
    seconds: number;
    identity: RequestContext;
  }) {
    const accessTtl = Math.min(accessSeconds, session.seconds);
    const accessToken = jwt.sign(
      { sid: session.id, identity: session.identity },
      this.config.AUTH_SECRET,
      {
        algorithm: "HS256",
        issuer: tokenIssuer,
        audience: tokenAudience,
        expiresIn: accessTtl,
      },
    );
    return {
      accessToken,
      accessTtl,
      refreshToken: session.refreshToken,
      refreshTtl: session.seconds,
    };
  }

  async authenticate(accessToken: string | undefined) {
    if (!accessToken) throw new UnauthorizedException();
    let payload: z.infer<typeof jwtPayload>;
    try {
      payload = jwtPayload.parse(
        jwt.verify(accessToken, this.config.AUTH_SECRET, {
          algorithms: ["HS256"],
          issuer: tokenIssuer,
          audience: tokenAudience,
        }),
      );
    } catch {
      throw new UnauthorizedException();
    }
    if (
      !(await this.store
        .isActive(payload.sid)
        .catch(redisProtectionUnavailable))
    )
      throw new UnauthorizedException();
    return payload.identity;
  }

  async refresh(token: string) {
    const result = await this.store
      .refresh(token)
      .catch(redisProtectionUnavailable);
    if (result.status !== "rotated") return result;
    const active = await this.database.withRequestTransaction(
      result.identity,
      (tx) => this.findAccount(tx, result.identity),
    );
    if (!active) {
      await this.store
        .revoke(result.refreshToken)
        .catch(redisProtectionUnavailable);
      return { status: "invalid" as const };
    }
    return { status: "rotated" as const, tokens: this.sessionCookies(result) };
  }

  async logout(token: string | undefined) {
    if (token) await this.store.revoke(token).catch(redisProtectionUnavailable);
  }

  async findAccount(tx: Prisma.TransactionClient, identity: RequestContext) {
    return tx.user.findFirst({
      where: {
        id: identity.userId,
        role: identity.role,
        collegeId: identity.collegeId,
        status: "active",
      },
      select: { email: true, emailVerifiedAt: true },
    });
  }

  async exportOwnAccount(
    tx: Prisma.TransactionClient,
    userId: string,
    pages: ExportPages,
  ) {
    const account = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        collegeId: true,
        email: true,
        emailVerifiedAt: true,
        adultDeclaredAt: true,
        createdAt: true,
      },
    });
    const consentRecords = await pages.read("consentRecords", (page) =>
      tx.consentRecord.findMany({
        ...page.prisma,
        where: { userId },
        select: { id: true, document: true, version: true, createdAt: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    );
    return {
      ...account,
      consentRecords: consentRecords.map(
        ({ document, version, createdAt }) => ({
          document,
          version,
          createdAt,
        }),
      ),
    };
  }

  async requestAccess(
    tx: Prisma.TransactionClient,
    identity: RequestContext,
    allowPending: boolean,
  ) {
    const versions = this.policyVersions();
    const [access] = await tx.$queryRaw<{ allowed: boolean }[]>`
      SELECT ${allowPending} OR (
        EXISTS (SELECT 1 FROM public.consent_records c
          WHERE c.user_id = u.id AND c.document = 'terms' AND c.version = ${versions.terms})
        AND EXISTS (SELECT 1 FROM public.consent_records c
          WHERE c.user_id = u.id AND c.document = 'privacy' AND c.version = ${versions.privacy})
      ) AS allowed
      FROM public.users u
      WHERE u.id = ${identity.userId}::uuid AND u.role::text = ${identity.role} AND u.status = 'active'
        AND u.college_id IS NOT DISTINCT FROM ${identity.collegeId}::uuid
    `;
    return access;
  }

  async sessionDetails(tx: Prisma.TransactionClient, identity: RequestContext) {
    const account = await this.findAccount(tx, identity);
    if (!account) throw new UnauthorizedException();
    const department =
      identity.role === "student"
        ? await this.profiles.findDepartment(tx, identity.userId)
        : null;
    return {
      role: identity.role,
      collegeEmailVerified:
        identity.role === "student" && account.emailVerifiedAt !== null,
      department,
      departmentSuggestion:
        identity.role === "student" && !department
          ? suggestDepartment(emailDomain(account.email))
          : null,
    };
  }

  async confirmDepartment(
    tx: Prisma.TransactionClient,
    identity: RequestContext,
    department: string,
  ) {
    if (identity.role !== "student") throw new UnauthorizedException();
    await this.profiles.confirmDepartment(
      tx,
      identity.userId,
      identity.collegeId,
      department,
    );
  }

  async managedEmail(tx: Prisma.TransactionClient, id: string) {
    const account = await tx.user.findUnique({
      where: { id },
      select: { email: true },
    });
    return account?.email ?? null;
  }

  listManagedUsers(tx: Prisma.TransactionClient, email: string) {
    return tx.user.findMany({
      where: email
        ? { email: { contains: email, mode: "insensitive" } }
        : undefined,
      select: { id: true, email: true, role: true, status: true },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: 50,
    });
  }

  async provisionCollegeAdmin(
    tx: Prisma.TransactionClient,
    collegeId: string,
    email: string,
  ) {
    const user = await tx.user.create({
      data: { email, collegeId, role: "college_admin" },
      select: { id: true },
    });
    return user.id;
  }

  async suspendManagedUser(tx: Prisma.TransactionClient, id: string) {
    const user = await tx.user.findUnique({
      where: { id },
      select: { collegeId: true },
    });
    if (!user) return null;
    const { count } = await tx.user.updateMany({
      where: { id, status: "active" },
      data: { status: "suspended" },
    });
    return { ...user, changed: count > 0 };
  }
}
