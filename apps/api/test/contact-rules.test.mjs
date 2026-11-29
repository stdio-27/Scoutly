import { describe, expect, test } from "vitest";
import { createCipheriv } from "node:crypto";
import {
  ContactEncryption,
  contactKeyId,
} from "../dist/modules/contacts/contact-encryption.js";
import { decideContact } from "../dist/modules/contacts/contact-rules.js";

const targets = {
  accept: "accepted",
  decline: "declined",
  withdraw: "withdrawn",
  expire: "expired",
};

describe("contact transitions", () => {
  for (const initiator of ["student", "recruiter"]) {
    for (const [action, target] of Object.entries(targets)) {
      test(
        initiator +
          " initiator, " +
          action +
          " permits only the right actor and supports retries",
        () => {
          const recipient = initiator === "student" ? "recruiter" : "student";
          const allowed =
            action === "expire"
              ? "system"
              : action === "withdraw"
                ? initiator
                : recipient;
          const row = {
            initiatedBy: initiator,
            action,
            due: action === "expire",
            priorConsent: true,
            initiatorConsented: true,
          };
          for (const actor of [initiator, recipient, "system"]) {
            for (const state of ["pending", ...Object.values(targets)]) {
              const decision = () => decideContact({ ...row, state, actor });
              if (
                actor === allowed &&
                (state === "pending" || state === target)
              )
                expect(decision()).toBe(target);
              else expect(decision).toThrow();
            }
          }
        },
      );
    }
  }

  test("accept requires consent from both sides and a live request", () => {
    const input = {
      state: "pending",
      initiatedBy: "recruiter",
      actor: "student",
      action: "accept",
      due: false,
      priorConsent: false,
      initiatorConsented: true,
    };
    expect(() => decideContact(input)).toThrow(/Explicit contact consent/);
    expect(decideContact({ ...input, explicitConsent: true })).toBe("accepted");
    expect(decideContact({ ...input, priorConsent: true })).toBe("accepted");
    expect(() =>
      decideContact({
        ...input,
        explicitConsent: true,
        initiatorConsented: false,
      }),
    ).toThrow(/revoked/);
    expect(() =>
      decideContact({ ...input, priorConsent: true, due: true }),
    ).toThrow(/expired/);
  });

  test("opening closure can expire a live request, and an early delayed job cannot", () => {
    const input = {
      state: "pending",
      initiatedBy: "student",
      actor: "system",
      action: "expire",
      due: false,
      priorConsent: false,
      initiatorConsented: true,
    };
    expect(() => decideContact(input)).toThrow(/still active/);
    expect(decideContact({ ...input, openingClosed: true })).toBe("expired");
  });
});

test("contact encryption authenticates the owner and field and uses fresh nonces", () => {
  const key = Buffer.alloc(32, 42);
  const encryption = new ContactEncryption(key);
  const phone = "+91 555 012 1234";
  const encrypted = encryption.encrypt(phone, "account:phone");
  expect(encrypted).not.toContain(phone);
  expect(encrypted.split(".").slice(0, 2)).toEqual(["v2", contactKeyId(key)]);
  expect(encryption.encrypt(phone, "account:phone")).not.toBe(encrypted);
  expect(encryption.decrypt(encrypted, "account:phone")).toBe(phone);
  expect(() => encryption.decrypt(encrypted, "other:phone")).toThrow();
  expect(() => encryption.decrypt(encrypted, "account:linkedin")).toThrow();
  expect(() =>
    new ContactEncryption(Buffer.alloc(32)).decrypt(encrypted, "account:phone"),
  ).toThrow();
  expect(encryption.decrypt(null, "account:phone")).toBeNull();
});

test("a rotated keyring reads retired and explicitly mapped legacy ciphertext", () => {
  const old = Buffer.alloc(32, 12);
  const next = Buffer.alloc(32, 23);
  const scope = "student:linkedin";
  const value = "https://www.linkedin.com/in/synthetic";
  const oldCiphertext = new ContactEncryption(old).encrypt(value, scope);
  const nonce = Buffer.alloc(12, 17);
  const legacy = createCipheriv("aes-256-gcm", old, nonce);
  legacy.setAAD(Buffer.from(scope));
  const body = Buffer.concat([legacy.update(value), legacy.final()]);
  const v1 = [
    "v1",
    ...[nonce, legacy.getAuthTag(), body].map((part) =>
      part.toString("base64url"),
    ),
  ].join(".");
  const rotated = new ContactEncryption(next, [old], contactKeyId(old));
  expect(rotated.decrypt(oldCiphertext, scope)).toBe(value);
  expect(rotated.decrypt(v1, scope)).toBe(value);
  expect(rotated.encrypt(value, scope).split(".")[1]).toBe(contactKeyId(next));
  expect(() => new ContactEncryption(next, [old]).decrypt(v1, scope)).toThrow(
    /key is unavailable/,
  );
  expect(() =>
    new ContactEncryption(next).decrypt(oldCiphertext, scope),
  ).toThrow(/key is unavailable/);
  expect(() =>
    rotated.decrypt(
      oldCiphertext.replace(contactKeyId(old), contactKeyId(next)),
      scope,
    ),
  ).toThrow();
});
