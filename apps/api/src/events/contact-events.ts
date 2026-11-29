import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client";

export const notificationReason = z.enum([
  "contact_pending",
  "contact_accepted",
  "contact_declined",
  "contact_withdrawn",
  "contact_expired",
  "consent_granted",
  "consent_revoked",
  "deadline",
  "opening_closed",
  "opening_filled",
  "invite_expired",
]);

export const contactEvent = z.discriminatedUnion("type", [
  z.strictObject({
    id: z.uuid(),
    type: z.literal("contact.expiry_scheduled"),
    requestId: z.uuid(),
    expiresAt: z.iso.datetime(),
  }),
  z.strictObject({
    id: z.uuid(),
    type: z.literal("notification.requested"),
    notificationId: z.uuid(),
  }),
]);
export type ContactEvent = z.infer<typeof contactEvent>;
type NewEvent<T = ContactEvent> = T extends ContactEvent
  ? Omit<T, "id">
  : never;

@Injectable()
export class ContactEventBus {
  async record(tx: Prisma.TransactionClient, input: NewEvent) {
    const event = contactEvent.parse({ ...input, id: randomUUID() });
    await tx.$executeRaw`
      INSERT INTO public.contact_outbox (id, event_type, payload, contact_request_id)
      VALUES (${event.id}::uuid, ${event.type}, ${JSON.stringify(event)}::jsonb,
        ${event.type === "contact.expiry_scheduled" ? event.requestId : null}::uuid)
    `;
    return event.id;
  }

  dispatch<T>(
    payload: unknown,
    handlers: {
      [K in ContactEvent["type"]]: (
        event: Extract<ContactEvent, { type: K }>,
      ) => Promise<T>;
    },
  ) {
    const event = contactEvent.parse(payload);
    switch (event.type) {
      case "contact.expiry_scheduled":
        return handlers[event.type](event);
      case "notification.requested":
        return handlers[event.type](event);
    }
  }
}
