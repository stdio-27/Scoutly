import { Injectable, UnauthorizedException } from "@nestjs/common";
import type { RequestContext } from "../../database/request-context";
import type { Prisma } from "../../generated/prisma/client";
import { ApplicationsService } from "../applications/applications.service";
import { AuthService } from "../auth/auth.service";
import {
  ContactsService,
  type ContactIdentity,
} from "../contacts/contacts.service";
import { ContactWorkflowService } from "../contacts/contact-workflow.service";
import { NotificationsService } from "../notifications/notifications.service";
import { OpeningsService } from "../openings/openings.service";
import { ProfilesService } from "../profiles/profiles.service";
import { SafetyService } from "../safety/safety.service";

type Tx = Prisma.TransactionClient;

@Injectable()
export class PrivacyService {
  constructor(
    private readonly auth: AuthService,
    private readonly profiles: ProfilesService,
    private readonly applications: ApplicationsService,
    private readonly contacts: ContactsService,
    private readonly workflow: ContactWorkflowService,
    private readonly openings: OpeningsService,
    private readonly notifications: NotificationsService,
    private readonly safety: SafetyService,
  ) {}

  async export(tx: Tx, actor: RequestContext) {
    const account = await this.auth.exportOwnAccount(tx, actor.userId);
    const student = actor.role === "student";
    const recruiter = actor.role === "recruiter";
    return {
      schemaVersion: 1,
      exportedAt: new Date(),
      account,
      student: student
        ? await this.profiles.exportOwnProfile(tx, actor.userId)
        : null,
      applications: student
        ? await this.applications.exportStudentApplications(tx)
        : [],
      openings: recruiter ? await this.openings.exportOwnOpenings(tx) : [],
      contacts:
        student || recruiter
          ? await this.contacts.exportOwnContacts(tx, actor as ContactIdentity)
          : null,
      notifications: await this.notifications.exportOwnNotifications(tx),
      safety: await this.safety.exportOwnSafety(tx),
    };
  }

  async requestDeletion(tx: Tx, actor: RequestContext) {
    if (actor.role === "recruiter") {
      for (const { id } of await this.openings.activeOwnedIds(tx))
        await this.workflow.transitionOpening(
          tx,
          actor as ContactIdentity,
          id,
          "close",
        );
    }
    const [deletion] = await tx.$queryRaw<{ purgeAt: Date | null }[]>`
      SELECT scoutly_context.request_account_deletion() AS "purgeAt"
    `;
    if (!deletion.purgeAt) throw new UnauthorizedException();
    return { purgeAt: deletion.purgeAt };
  }
}
