import { ConflictException } from "@nestjs/common";
import type { z } from "zod";
import type { contactRole, contactState } from "./contact-contract";

export type Party = z.infer<typeof contactRole>;
export type ContactState = z.infer<typeof contactState>;
export type Decision = "accept" | "decline" | "withdraw" | "expire";
const targets = {
  accept: "accepted",
  decline: "declined",
  withdraw: "withdrawn",
  expire: "expired",
} as const;

export function decideContact(input: {
  state: ContactState;
  initiatedBy: Party;
  actor: Party | "system";
  action: Decision;
  due: boolean;
  openingClosed?: boolean;
  explicitConsent?: boolean;
  priorConsent: boolean;
  initiatorConsented: boolean;
}): ContactState {
  const { state, action, actor, due, initiatedBy, openingClosed } = input;
  const target = targets[action];
  const allowedActor =
    action === "expire"
      ? actor === "system"
      : actor !== "system" &&
        (action === "withdraw" ? actor === initiatedBy : actor !== initiatedBy);
  if (!allowedActor)
    throw new ConflictException(
      "That action is unavailable for this contact request.",
    );
  if (state === target) return state;
  if (state !== "pending")
    throw new ConflictException(
      "The contact request has already been resolved.",
    );
  if (action === "expire" ? !due && !openingClosed : due)
    throw new ConflictException(
      action === "expire"
        ? "The contact request is still active."
        : "The contact request has expired.",
    );
  if (action === "accept" && !input.explicitConsent && !input.priorConsent)
    throw new ConflictException("Explicit contact consent is required.");
  if (action === "accept" && !input.initiatorConsented)
    throw new ConflictException("The initiator has revoked contact consent.");
  return target;
}
