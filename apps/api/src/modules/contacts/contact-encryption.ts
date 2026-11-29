import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

export const developmentContactKey = () =>
  createHash("sha256").update("scoutly-development-contact-key").digest();
export const contactKeyId = (key: Buffer) =>
  createHash("sha256").update(key).digest("hex").slice(0, 32);

export class ContactEncryption {
  private readonly keyId: string;
  private readonly keys: Map<string, Buffer>;

  constructor(
    private readonly key: Buffer,
    retired: Buffer[] = [],
    private readonly legacyId?: string,
  ) {
    this.keyId = contactKeyId(key);
    this.keys = new Map(
      [key, ...retired].map((entry) => [contactKeyId(entry), entry]),
    );
  }

  encrypt(value: string | null, scope: string) {
    if (value === null) return null;
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(Buffer.from("v2:" + this.keyId + ":" + scope));
    const encrypted = Buffer.concat([
      cipher.update(value, "utf8"),
      cipher.final(),
    ]);
    return [
      "v2",
      this.keyId,
      nonce.toString("base64url"),
      cipher.getAuthTag().toString("base64url"),
      encrypted.toString("base64url"),
    ].join(".");
  }

  decrypt(value: string | null, scope: string) {
    if (value === null) return null;
    const [version, ...fields] = value.split(".");
    const legacy = version === "v1" && fields.length === 3;
    if (!legacy && (version !== "v2" || fields.length !== 4))
      throw new Error("Invalid contact ciphertext");
    const id = legacy ? this.legacyId : fields.shift();
    const key = id && this.keys.get(id);
    if (!key) throw new Error("Contact encryption key is unavailable");
    const [nonce, tag, encrypted] = fields;
    if (
      !/^[\w-]{16}$/.test(nonce) ||
      !/^[\w-]{22}$/.test(tag) ||
      !/^[\w-]+$/.test(encrypted)
    )
      throw new Error("Invalid contact ciphertext");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(nonce, "base64url"),
    );
    decipher.setAAD(Buffer.from(legacy ? scope : "v2:" + id + ":" + scope));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(encrypted, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  }
}
