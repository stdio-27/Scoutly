import type { ExportPages } from "../privacy/export-pages";
import {
  afterId,
  afterTimestamp,
  timestampKey,
  type Page,
} from "../../http-pagination";
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
} from "@nestjs/common";
import { createRedis } from "../../security/safe-redis";
import type { z } from "zod";
import { loadConfig } from "../../config";
import type { RequestContext } from "../../database/request-context";
import {
  ContactEventBus,
  type notificationReason,
} from "../../events/contact-events";
import { Prisma } from "../../generated/prisma/client";
import { withoutContactText } from "../applications/application-rules";
import { NotificationsService } from "../notifications/notifications.service";
import { RecruitersService } from "../recruiters/recruiters.service";
import type { preferenceInput } from "./contact-contract";
import {
  ContactEncryption,
  contactKeyId,
  developmentContactKey,
} from "./contact-encryption";
import {
  decideContact,
  type ContactState,
  type Decision,
  type Party,
} from "./contact-rules";

type Tx = Prisma.TransactionClient;
export type ContactIdentity = RequestContext & { role: Party };
type Reason = z.infer<typeof notificationReason>;
type Parties = {
  collegeId: string;
  studentUserId: string;
  recruiterUserId: string;
  organizationId: string;
  openingId: string | null;
};
export type RequestRow = Omit<Parties, "recruiterUserId"> & {
  recruiterUserId: string | null;
  id: string;
  applicationId: string | null;
  initiatedBy: Party;
  state: ContactState;
  message: string;
  createdAt: Date;
  expiresAt: Date;
  studentConsented: boolean;
  recruiterConsented: boolean;
};
type Preferences = {
  shareEmail: boolean;
  phoneCiphertext: string | null;
  linkedinCiphertext: string | null;
};
const parties = Prisma.sql`college_id AS "collegeId", student_user_id AS "studentUserId",
  recruiter_user_id AS "recruiterUserId", organization_id AS "organizationId", opening_id AS "openingId"`;
const fields = Prisma.sql`id, ${parties}, application_id AS "applicationId",
  initiated_by AS "initiatedBy", state, message, created_at AS "createdAt", expires_at AS "expiresAt",
  student_consented AS "studentConsented", recruiter_consented AS "recruiterConsented"`;
const preferenceColumns = Prisma.sql`share_email AS "shareEmail", phone_ciphertext AS "phoneCiphertext", linkedin_ciphertext AS "linkedinCiphertext"`;

function consentFor(row: RequestRow, role: Party) {
  return role === "student" ? row.studentConsented : row.recruiterConsented;
}

function conflict() {
  return new ConflictException(
    "The contact request has already been resolved.",
  );
}

@Injectable()
export class ContactsService implements OnModuleDestroy {
  async exportOwnContacts(tx: Tx, actor: ContactIdentity, pages: ExportPages) {
    const requests = await pages.read(
      "contactRequests",
      (page) => tx.$queryRaw<RequestRow[]>`
      SELECT ${fields} FROM public.contact_requests WHERE ${afterId(page, Prisma.sql`id`)}
      ORDER BY id LIMIT ${page.take}
    `,
    );
    return {
      preferences: await this.preferences(tx, actor),
      requests: requests.map((row) => ({
        id: row.id,
        openingId: row.openingId,
        applicationId: row.applicationId,
        state: row.state,
        initiatedBy: row.initiatedBy,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        consent: consentFor(row, actor.role),
        message: row.initiatedBy === actor.role ? row.message : null,
      })),
    };
  }
  private readonly config = loadConfig();
  private readonly encryption = new ContactEncryption(
    this.config.CONTACT_ENCRYPTION_KEY
      ? Buffer.from(this.config.CONTACT_ENCRYPTION_KEY, "hex")
      : developmentContactKey(),
    this.config.CONTACT_ENCRYPTION_RETIRED_KEYS.map((key) =>
      Buffer.from(key, "hex"),
    ),
    this.config.CONTACT_ENCRYPTION_LEGACY_KEY_ID ??
      (this.config.CONTACT_ENCRYPTION_KEY
        ? undefined
        : contactKeyId(developmentContactKey())),
  );
  private readonly redis = createRedis(this.config.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });

  constructor(
    private readonly events: ContactEventBus,
    private readonly recruiters: RecruitersService,
    private readonly notifications: NotificationsService,
  ) {}

  private async useDiscoveryScope(tx: Tx) {
    await tx.$queryRaw`SELECT set_config('scoutly.discovery_scope', ${this.config.RECRUITER_SCOPE}, true)`;
  }

  private async organization(tx: Tx, userId: string) {
    const recruiter = await this.recruiters.requireApproval(tx, userId);
    if (recruiter.organization.status !== "active")
      throw new ForbiddenException("An active organization is required.");
    return recruiter.organizationId;
  }

  private async audit(
    tx: Tx,
    actorUserId: string | null,
    collegeId: string | null,
    resourceId: string,
    action: string,
    resourceType = "contact_request",
  ) {
    await tx.auditLog.createMany({
      data: { actorUserId, collegeId, action, resourceType, resourceId },
    });
  }

  private async notify(
    tx: Tx,
    row: RequestRow,
    reason: Reason,
    actorId: string | null,
    skipStudent = false,
  ) {
    if (!skipStudent && row.studentUserId !== actorId) {
      await this.notifications.request(tx, {
        subjectId: row.id,
        userId: row.studentUserId,
        collegeId: row.collegeId,
        reason,
      });
    }
    if (row.recruiterUserId && row.recruiterUserId !== actorId) {
      await this.notifications.request(tx, {
        subjectId: row.id,
        userId: row.recruiterUserId,
        collegeId: null,
        reason,
      });
    }
  }

  async recordApplicationConsent(
    tx: Tx,
    applicationId: string,
    identity: { userId: string; collegeId: string },
  ) {
    const changed = await tx.$executeRaw`
      INSERT INTO public.application_contact_consents (application_id, college_id, student_user_id)
      VALUES (${applicationId}::uuid, ${identity.collegeId}::uuid, ${identity.userId}::uuid)
      ON CONFLICT (application_id) DO NOTHING
    `;
    if (changed)
      await this.audit(
        tx,
        identity.userId,
        identity.collegeId,
        applicationId,
        "contact_consent_granted",
        "application",
      );
  }

  async inviteApplication(tx: Tx, applicationId: string, actorId: string) {
    const [target] = await tx.$queryRaw<
      Parties[]
    >`SELECT ${parties} FROM scoutly_context.contact_application_parties(${applicationId}::uuid)`;
    if (!target)
      throw new ForbiddenException("This applicant cannot be invited.");
    const [consent] = await tx.$queryRaw<{ exists: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM public.application_contact_consents WHERE application_id = ${applicationId}::uuid)
    `;
    return this.create(
      tx,
      target,
      "recruiter",
      actorId,
      "",
      applicationId,
      consent.exists,
    );
  }

  async studentOutreach(
    tx: Tx,
    actorId: string,
    openingId: string,
    message: string,
  ) {
    const [target] = await tx.$queryRaw<
      Parties[]
    >`SELECT ${parties} FROM scoutly_context.contact_opening_target(${openingId}::uuid)`;
    if (!target)
      throw new NotFoundException("This opening is unavailable for outreach.");
    return this.create(tx, target, "student", actorId, message, null, true);
  }

  async recruiterOutreach(
    tx: Tx,
    actorId: string,
    handle: string,
    message: string,
  ) {
    const organizationId = await this.organization(tx, actorId);
    const student = await this.visibleStudent(tx, handle);
    return this.create(
      tx,
      {
        collegeId: student.collegeId,
        studentUserId: student.userId,
        recruiterUserId: actorId,
        organizationId,
        openingId: null,
      },
      "recruiter",
      actorId,
      message,
      null,
      false,
    );
  }

  private async visibleStudent(tx: Tx, handle: string) {
    await this.useDiscoveryScope(tx);
    const [profile] = await tx.$queryRaw<
      { id: string; userId: string; collegeId: string }[]
    >`
      SELECT id, user_id AS "userId", college_id AS "collegeId"
      FROM scoutly_context.contact_visible_profile(NULL, ${handle})
    `;
    if (!profile) throw new NotFoundException("Profile not found.");
    return profile;
  }

  private async create(
    tx: Tx,
    target: Parties,
    initiatedBy: Party,
    actorId: string,
    message: string,
    applicationId: string | null,
    studentConsented: boolean,
  ) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"contact-cap:" + actorId}, 0))`;
    const actorColumn =
      initiatedBy === "student"
        ? Prisma.sql`student_user_id`
        : Prisma.sql`recruiter_user_id`;
    const [quota] = await tx.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM public.contact_requests
      WHERE initiated_by = ${initiatedBy} AND created_at > clock_timestamp() - interval '24 hours'
        AND ${actorColumn} = ${actorId}::uuid
    `;
    if (
      quota.count >=
      (initiatedBy === "student"
        ? this.config.CONTACT_OUTREACH_PER_DAY
        : this.config.CONTACT_INVITES_PER_DAY)
    )
      throw new HttpException(
        "Daily contact request limit reached.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const [row] = await tx.$queryRaw<RequestRow[]>`
      INSERT INTO public.contact_requests (college_id, student_user_id, recruiter_user_id, organization_id,
        opening_id, application_id, initiated_by, message, expires_at, student_consented, recruiter_consented)
      VALUES (${target.collegeId}::uuid, ${target.studentUserId}::uuid, ${target.recruiterUserId}::uuid,
        ${target.organizationId}::uuid, ${target.openingId}::uuid, ${applicationId}::uuid, ${initiatedBy},
        ${withoutContactText(message)}, clock_timestamp() + make_interval(hours => ${this.config.CONTACT_EXPIRY_HOURS}::int),
        ${studentConsented}, ${initiatedBy === "recruiter"})
      ON CONFLICT DO NOTHING RETURNING ${fields}
    `;
    if (!row) throw new ConflictException("A contact request already exists.");
    await this.audit(
      tx,
      actorId,
      row.collegeId,
      row.id,
      "contact_consent_granted",
    );
    await this.notify(tx, row, "contact_pending", actorId);
    await this.events.record(tx, {
      type: "contact.expiry_scheduled",
      requestId: row.id,
      expiresAt: row.expiresAt.toISOString(),
    });
    return row;
  }

  async find(tx: Tx, id: string) {
    const [row] = await tx.$queryRaw<
      RequestRow[]
    >`SELECT ${fields} FROM public.contact_requests WHERE id = ${id}::uuid`;
    if (!row) throw new NotFoundException("Contact request not found.");
    return row;
  }

  async findInvite(tx: Tx, applicationId: string) {
    const [row] = await tx.$queryRaw<RequestRow[]>`
      SELECT ${fields} FROM public.contact_requests WHERE application_id = ${applicationId}::uuid
    `;
    return row;
  }

  async pendingForOpening(tx: Tx, openingId: string) {
    return tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM public.contact_requests
      WHERE opening_id = ${openingId}::uuid AND application_id IS NULL AND state = 'pending' ORDER BY id
    `;
  }

  async expireCandidates(tx: Tx) {
    return tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM public.contact_requests WHERE state = 'pending' AND expires_at <= clock_timestamp()
      ORDER BY expires_at, id LIMIT 100
    `;
  }

  async expireIfPending(
    tx: Tx,
    id: string,
    options: { openingClosed?: boolean; skipStudent?: boolean } = {},
  ) {
    const { openingClosed = false, skipStudent } = options;
    const [pending] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM public.contact_requests WHERE id = ${id}::uuid AND state = 'pending'
        AND (${openingClosed} OR expires_at <= clock_timestamp()) FOR UPDATE
    `;
    if (!pending) return false;
    return (
      await this.transition(tx, id, null, "expire", {
        openingClosed,
        skipStudent,
      })
    ).changed;
  }

  async transition(
    tx: Tx,
    id: string,
    actor: { role: Party; userId: string } | null,
    action: Decision,
    options: {
      consent?: boolean;
      openingClosed?: boolean;
      notify?: boolean;
      skipStudent?: boolean;
    } = {},
  ) {
    await tx.$queryRaw`SELECT id FROM public.contact_requests WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await this.find(tx, id);
    const [clock] = await tx.$queryRaw<
      { due: boolean }[]
    >`SELECT ${row.expiresAt}::timestamptz <= clock_timestamp() AS due`;
    const priorConsent = !!actor && consentFor(row, actor.role);
    const state = decideContact({
      state: row.state,
      initiatedBy: row.initiatedBy,
      actor: actor?.role ?? "system",
      action,
      due: clock.due,
      openingClosed: options.openingClosed,
      explicitConsent: options.consent,
      priorConsent,
      initiatorConsented: consentFor(row, row.initiatedBy),
    });
    if (state === row.state) return { row, changed: false };
    const studentConsented =
      row.studentConsented ||
      (action === "accept" && actor?.role === "student");
    const recruiterConsented =
      row.recruiterConsented ||
      (action === "accept" && actor?.role === "recruiter");
    const updated = await tx.$executeRaw`
      UPDATE public.contact_requests SET state = ${state}, resolved_at = clock_timestamp(),
        student_consented = ${studentConsented}, recruiter_consented = ${recruiterConsented}
      WHERE id = ${id}::uuid AND state = 'pending'
        AND (${state === "expired"} OR expires_at > statement_timestamp())
    `;
    if (!updated) throw conflict();
    // An opening closure is attributed to the recruiter closing it.
    const actorId =
      actor?.userId ?? (options.openingClosed ? row.recruiterUserId : null);
    if (action === "accept" && !priorConsent) {
      await this.audit(
        tx,
        actorId,
        row.collegeId,
        row.id,
        "contact_consent_granted",
      );
      await this.notify(tx, row, "consent_granted", actorId);
    }
    if (options.notify !== false)
      await this.notify(
        tx,
        row,
        ("contact_" + state) as Reason,
        actorId,
        options.skipStudent,
      );
    return {
      row: { ...row, state, studentConsented, recruiterConsented },
      changed: true,
    };
  }

  async changeConsent(
    tx: Tx,
    id: string,
    actor: ContactIdentity,
    consent: boolean,
  ) {
    await tx.$queryRaw`SELECT id FROM public.contact_requests WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await this.find(tx, id);
    if (
      row.state !== "accepted" &&
      !(row.state === "pending" && (!consent || actor.role === row.initiatedBy))
    )
      throw new ConflictException(
        "Contact consent cannot be changed for this request.",
      );
    if (consentFor(row, actor.role) === consent)
      return this.view(row, actor.role);
    const studentConsented =
      actor.role === "student" ? consent : row.studentConsented;
    const recruiterConsented =
      actor.role === "recruiter" ? consent : row.recruiterConsented;
    await tx.$executeRaw`UPDATE public.contact_requests SET student_consented = ${studentConsented},
      recruiter_consented = ${recruiterConsented} WHERE id = ${id}::uuid`;
    const reason = consent ? "consent_granted" : "consent_revoked";
    await this.audit(tx, actor.userId, row.collegeId, id, "contact_" + reason);
    await this.notify(tx, row, reason, actor.userId);
    return this.view(
      { ...row, studentConsented, recruiterConsented },
      actor.role,
    );
  }

  view(row: RequestRow, role: Party) {
    const {
      id,
      openingId,
      applicationId,
      initiatedBy,
      state,
      message,
      createdAt,
      expiresAt,
    } = row;
    return {
      id,
      openingId,
      applicationId,
      initiatedBy,
      state,
      message,
      createdAt,
      expiresAt,
      myConsent: consentFor(row, role),
      canReveal:
        state === "accepted" && row.studentConsented && row.recruiterConsented,
    };
  }

  async list(tx: Tx, role: Party, page: Page) {
    if (role === "recruiter") await this.useDiscoveryScope(tx);
    const rows = await tx.$queryRaw<
      (RequestRow & {
        counterpartyLabel: string | null;
        blocked: boolean;
        pageTimestamp: string;
      })[]
    >`
      SELECT recent.*, scoutly_context.contact_request_label(id) AS "counterpartyLabel",
        coalesce(scoutly_context.recruiter_blocked("recruiterUserId","studentUserId"),false) AS blocked
      FROM (
        SELECT ${fields}, ${timestampKey(Prisma.sql`created_at`)}
        FROM public.contact_requests WHERE ${afterTimestamp(page, Prisma.sql`created_at`, Prisma.sql`id`, "desc")}
        ORDER BY created_at DESC, id LIMIT ${page.take}
      ) recent
      ORDER BY "createdAt" DESC, id
    `;
    return page.finish(rows).map((row) => {
      const view = this.view(row, role);
      return {
        ...view,
        counterpartyLabel: row.counterpartyLabel,
        blocked: row.blocked,
        canReveal: view.canReveal && !row.blocked,
      };
    });
  }

  async reveal(tx: Tx, id: string, actor: ContactIdentity) {
    const attempts = (await this.redis.eval(
      "local n=redis.call('INCR', KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n",
      1,
      "scoutly:contact-reveal:" + actor.userId,
    )) as number;
    if (attempts > this.config.CONTACT_REVEALS_PER_MINUTE)
      throw new HttpException(
        "Contact reveal limit reached.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const request = await this.find(tx, id);
    const [values] = await tx.$queryRaw<
      { email: string | null; phone: string | null; linkedin: string | null }[]
    >`
      SELECT email, phone_ciphertext AS phone, linkedin_ciphertext AS linkedin
      FROM scoutly_context.reveal_contact_values(${id}::uuid)
    `;
    if (!values)
      throw new ForbiddenException("Mutual contact consent is required.");
    const owner =
      actor.role === "student"
        ? request.recruiterUserId
        : request.studentUserId;
    return {
      email: values.email,
      phone: this.encryption.decrypt(values.phone, owner + ":phone"),
      linkedin: this.encryption.decrypt(values.linkedin, owner + ":linkedin"),
    };
  }

  async preferences(tx: Tx, identity: ContactIdentity) {
    const [row] = await tx.$queryRaw<Preferences[]>`
      SELECT ${preferenceColumns} FROM public.contact_preferences WHERE user_id = ${identity.userId}::uuid
    `;
    return {
      shareEmail: row?.shareEmail ?? false,
      phone: this.encryption.decrypt(
        row?.phoneCiphertext ?? null,
        identity.userId + ":phone",
      ),
      linkedin: this.encryption.decrypt(
        row?.linkedinCiphertext ?? null,
        identity.userId + ":linkedin",
      ),
    };
  }

  async setPreferences(
    tx: Tx,
    actor: ContactIdentity,
    input: z.infer<typeof preferenceInput>,
  ) {
    const organizationId =
      actor.role === "recruiter"
        ? await this.organization(tx, actor.userId)
        : null;
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"contact-preference:" + actor.userId}, 0))`;
    const old = await this.preferences(tx, actor);
    const changes = (["shareEmail", "phone", "linkedin"] as const).filter(
      (key) => old[key] !== input[key],
    );
    if (!changes.length) return old;
    await tx.$executeRaw`INSERT INTO public.contact_preferences
      (user_id, college_id, organization_id, share_email, phone_ciphertext, linkedin_ciphertext)
      VALUES (${actor.userId}::uuid, ${actor.collegeId}::uuid, ${organizationId}::uuid, ${input.shareEmail},
        ${this.encryption.encrypt(input.phone, actor.userId + ":phone")}, ${this.encryption.encrypt(input.linkedin, actor.userId + ":linkedin")})
      ON CONFLICT (user_id,college_id,organization_id) DO UPDATE SET share_email = EXCLUDED.share_email,
        phone_ciphertext = EXCLUDED.phone_ciphertext, linkedin_ciphertext = EXCLUDED.linkedin_ciphertext
    `;
    for (const key of changes) {
      const action = input[key]
        ? "contact_preference_granted"
        : "contact_preference_revoked";
      await this.audit(
        tx,
        actor.userId,
        actor.collegeId,
        actor.userId,
        action + "_" + key,
        "contact_preference",
      );
    }
    return input;
  }

  async saveStudent(tx: Tx, actorId: string, handle: string) {
    const organizationId = await this.organization(tx, actorId);
    const student = await this.visibleStudent(tx, handle);
    await tx.$executeRaw`INSERT INTO public.saved_students (recruiter_user_id,organization_id,college_id,student_profile_id)
      VALUES (${actorId}::uuid,${organizationId}::uuid,${student.collegeId}::uuid,${student.id}::uuid) ON CONFLICT DO NOTHING`;
    return { handle };
  }

  async removeStudent(tx: Tx, actorId: string, handle: string) {
    const organizationId = await this.organization(tx, actorId);
    const student = await this.visibleStudent(tx, handle);
    await tx.$executeRaw`DELETE FROM public.saved_students WHERE recruiter_user_id = ${actorId}::uuid
      AND organization_id = ${organizationId}::uuid AND student_profile_id = ${student.id}::uuid`;
  }

  async savedStudents(tx: Tx, actorId: string, page: Page) {
    await this.organization(tx, actorId);
    await this.useDiscoveryScope(tx);
    const rows = await tx.$queryRaw<
      { id: string; handle: string; pageTimestamp: string }[]
    >`
      SELECT s.student_profile_id AS id, p.handle, ${timestampKey(Prisma.sql`s.created_at`)} FROM public.saved_students s
      JOIN LATERAL scoutly_context.contact_visible_profile(s.student_profile_id, NULL) p ON true
      WHERE ${afterTimestamp(page, Prisma.sql`s.created_at`, Prisma.sql`s.student_profile_id`, "desc")}
      ORDER BY s.created_at DESC, s.student_profile_id LIMIT ${page.take}
    `;
    return page.finish(rows).map(({ handle }) => ({ handle }));
  }

  async activity(tx: Tx, page: Page) {
    const rows = await tx.$queryRaw<
      { id: string; organization: string; views: number; contacts: number }[]
    >`
      SELECT organization_id AS id, organization, views, contacts
      FROM scoutly_context.contact_activity_summary(clock_timestamp() - make_interval(days => ${this.config.CONTACT_ACTIVITY_DAYS}::int))
      WHERE ${afterId(page, Prisma.sql`organization_id`)} ORDER BY organization_id LIMIT ${page.take}`;
    return page
      .finish(rows)
      .map(({ id, ...row }) => ({ organizationId: id, ...row }));
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }
}
