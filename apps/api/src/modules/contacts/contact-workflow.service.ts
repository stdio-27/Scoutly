import type { Page } from "../../http-pagination";
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import type {
  reviewInput,
  submitInput,
} from "../applications/application-contract";
import { ApplicationsService } from "../applications/applications.service";
import { NotificationsService } from "../notifications/notifications.service";
import { OpeningsService } from "../openings/openings.service";
import type { contactDecision } from "./contact-contract";
import { ContactsService, type ContactIdentity } from "./contacts.service";

type Tx = Prisma.TransactionClient;

@Injectable()
export class ContactWorkflowService {
  constructor(
    private readonly applications: ApplicationsService,
    private readonly openings: OpeningsService,
    private readonly contacts: ContactsService,
    private readonly notifications: NotificationsService,
  ) {}

  async submit(
    tx: Tx,
    actor: ContactIdentity,
    openingId: string,
    input: z.infer<typeof submitInput>,
  ) {
    const application = await this.applications.submit(
      tx,
      actor.userId,
      openingId,
      input,
    );
    if (input.contactConsent && actor.collegeId)
      await this.contacts.recordApplicationConsent(tx, application.id, {
        userId: actor.userId,
        collegeId: actor.collegeId,
      });
    return application;
  }

  async mine(tx: Tx, page: Page) {
    return this.applications.mine(tx, page, (ids) =>
      this.notifications.applicationNotices(tx, ids),
    );
  }

  async studentOutreach(
    tx: Tx,
    actor: ContactIdentity,
    openingId: string,
    message: string,
  ) {
    const opening = await this.openings.lockOpenForApplication(tx, openingId);
    if (!opening || opening.status !== "published")
      throw new NotFoundException("Opening not found.");
    return this.contacts.view(
      await this.contacts.studentOutreach(tx, actor.userId, openingId, message),
      actor.role,
    );
  }

  async review(
    tx: Tx,
    actor: ContactIdentity,
    openingId: string,
    id: string,
    input: z.infer<typeof reviewInput>,
  ) {
    if (input.action === "invite")
      await this.openings.lockOpenForApplication(tx, openingId);
    const application = await this.applications.lockForContact(tx, id);
    if (!application || application.openingId !== openingId)
      throw new NotFoundException("Application not found.");
    const previous = await this.contacts.findInvite(tx, id);
    if (
      input.action === "invite" &&
      application.state === "invited" &&
      previous?.state === "pending"
    )
      return { id, state: application.state };
    if (
      input.action === "decline" &&
      application.state === "declined" &&
      previous?.state === "withdrawn"
    )
      return { id, state: application.state };
    const updated = await this.applications.review(
      tx,
      actor.userId,
      openingId,
      id,
      input,
    );
    if (input.action === "invite")
      await this.contacts.inviteApplication(tx, id, actor.userId);
    if (input.action === "decline" && previous)
      await this.contacts.transition(tx, previous.id, actor, "withdraw");
    return updated;
  }

  async withdraw(tx: Tx, actor: ContactIdentity, id: string) {
    const application = await this.applications.lockForContact(tx, id);
    if (!application) throw new NotFoundException("Application not found.");
    const invite = await this.contacts.findInvite(tx, id);
    if (application.state === "withdrawn" && invite?.state === "declined")
      return { id, state: application.state };
    if (application.state === "invited" && invite)
      await this.contacts.transition(tx, invite.id, actor, "decline");
    return this.applications.withdraw(tx, id);
  }

  async decide(
    tx: Tx,
    actor: ContactIdentity,
    id: string,
    input: z.infer<typeof contactDecision>,
  ) {
    const invite = await this.contacts.find(tx, id);
    if (invite.applicationId)
      await this.applications.lockForContact(tx, invite.applicationId);
    if (invite.applicationId && input.action === "withdraw")
      throw new ConflictException(
        "Use the application review to retract an invitation.",
      );
    const transition = await this.contacts.transition(
      tx,
      id,
      actor,
      input.action,
      {
        consent: input.action === "accept" ? input.consent : undefined,
      },
    );
    if (transition.changed && invite.applicationId)
      await this.applications.resolveInvite(
        tx,
        invite.applicationId,
        input.action === "accept" ? "connected" : "withdrawn",
      );
    return this.contacts.view(transition.row, actor.role);
  }

  async consent(tx: Tx, actor: ContactIdentity, id: string, consent: boolean) {
    const row = await this.contacts.find(tx, id);
    if (row.applicationId)
      await this.applications.lockForContact(tx, row.applicationId);
    return this.contacts.changeConsent(tx, id, actor, consent);
  }

  async expire(tx: Tx, id: string) {
    const request = await this.contacts.find(tx, id);
    if (request.state !== "pending") return;
    if (request.applicationId)
      await this.applications.lockForContact(tx, request.applicationId);
    const transition = await this.contacts.expireIfPending(tx, id, {
      skipStudent: request.applicationId !== null,
    });
    if (transition && request.applicationId) {
      await this.applications.resolveInvite(
        tx,
        request.applicationId,
        "expired",
      );
      await this.notifications.applicationNotice(
        tx,
        request.applicationId,
        "invite_expired",
      );
    }
  }

  async transitionOpening(
    tx: Tx,
    actor: ContactIdentity,
    openingId: string,
    action: "publish" | "pause" | "close" | "fill",
  ) {
    const opening = await this.openings.transition(
      tx,
      actor.userId,
      openingId,
      action,
    );
    if (action !== "close" && action !== "fill") return opening;
    const reason = action === "fill" ? "opening_filled" : "opening_closed";
    for (const application of await this.applications.lockOpenForClosure(
      tx,
      openingId,
    )) {
      if (application.state === "invited") {
        const request = await this.contacts.findInvite(tx, application.id);
        if (!request)
          throw new Error("An invited application has no contact request.");
        await this.contacts.transition(tx, request.id, null, "expire", {
          openingClosed: true,
          notify: false,
        });
      }
      if (await this.applications.expireForOpening(tx, application.id, reason))
        await this.notifications.applicationNotice(tx, application.id, reason);
    }
    for (const { id } of await this.contacts.pendingForOpening(tx, openingId))
      await this.contacts.expireIfPending(tx, id, { openingClosed: true });
    return opening;
  }
}
