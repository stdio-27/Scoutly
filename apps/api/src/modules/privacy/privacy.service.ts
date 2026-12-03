import type { ExportPages } from "./export-pages";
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

  async export(tx: Tx, actor: RequestContext, pages: ExportPages) {
    const account = await this.auth.exportOwnAccount(tx, actor.userId, pages);
    const student = actor.role === "student";
    const recruiter = actor.role === "recruiter";
    const data = {
      schemaVersion: 1,
      exportedAt: new Date(),
      account,
      student: student
        ? await this.profiles.exportOwnProfile(tx, actor.userId, pages)
        : null,
      applications: student
        ? await pages.read("applications", (page) =>
            this.applications.exportStudentApplications(tx, page),
          )
        : [],
      openings: recruiter
        ? await pages.read("openings", (page) =>
            this.openings.exportOwnOpenings(tx, page),
          )
        : [],
      contacts:
        student || recruiter
          ? await this.contacts.exportOwnContacts(
              tx,
              actor as ContactIdentity,
              pages,
            )
          : null,
      notifications: await pages.read("notifications", (page) =>
        this.notifications.exportOwnNotifications(tx, page),
      ),
      safety: await this.safety.exportOwnSafety(tx, pages),
    };
    return { ...data, nextCursor: pages.nextCursor };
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
