import { applyDecorators, BadRequestException } from "@nestjs/common";
import { ApiQuery } from "@nestjs/swagger";
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import { z } from "zod";
import { loadConfig } from "./config";
import { Prisma } from "./generated/prisma/client";

const cursorShape = z.tuple([
  z.string(),
  z.uuid(),
  z.iso.datetime().optional(),
]);
type Cursor = { id: string; timestamp?: string };
export type PageQuery = { limit?: unknown; cursor?: unknown };

function cursorKey() {
  return createHmac("sha256", loadConfig().AUTH_SECRET)
    .update("scoutly-pagination-v1")
    .digest();
}

export function encodeCursor(scope: string, value: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cursorKey(), iv).setAAD(
    Buffer.from(scope),
  );
  const data = Buffer.concat([
    cipher.update(JSON.stringify(value)),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}

export function decodeCursor(scope: string, token: string): unknown {
  const encoded = Buffer.from(token, "base64url");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    cursorKey(),
    encoded.subarray(0, 12),
  )
    .setAAD(Buffer.from(scope))
    .setAuthTag(encoded.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([
      decipher.update(encoded.subarray(28)),
      decipher.final(),
    ]).toString("utf8"),
  );
}

export function timestampKey(column: Prisma.Sql) {
  return Prisma.sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "pageTimestamp"`;
}

export function afterTimestamp(
  page: Page,
  column: Prisma.Sql,
  id: Prisma.Sql,
  direction: "asc" | "desc",
) {
  if (!page.after) return Prisma.sql`TRUE`;
  if (!page.after.timestamp)
    throw new BadRequestException("Invalid pagination cursor");
  const timestamp = Prisma.sql`${page.after.timestamp}::timestamptz`;
  const comparison = direction === "asc" ? Prisma.sql`>` : Prisma.sql`<`;
  return Prisma.sql`(${column} ${comparison} ${timestamp} OR (${column} = ${timestamp} AND ${id} > ${page.after.id}::uuid))`;
}

export function afterId(page: Page, id: Prisma.Sql) {
  return page.after
    ? Prisma.sql`${id} > ${page.after.id}::uuid`
    : Prisma.sql`TRUE`;
}

export function ApiPagination() {
  return applyDecorators(
    ApiQuery({ name: "limit", required: false, type: Number }),
    ApiQuery({ name: "cursor", required: false, type: String }),
  );
}

export type PageResponse = {
  setHeader(name: string, value: string): unknown;
};

export class Page {
  readonly limit: number;
  readonly after?: Cursor;
  next: string | null = null;

  constructor(
    private readonly scope: string,
    input: { limit?: unknown; cursor?: unknown },
  ) {
    const max = loadConfig().LIST_MAX_PAGE_SIZE;
    const parsed = z
      .object({
        limit: z
          .string()
          .regex(/^[1-9]\d*$/)
          .transform(Number)
          .pipe(z.number().int().max(max))
          .optional(),
        cursor: z
          .string()
          .regex(/^[\w-]+$/)
          .max(600)
          .optional(),
      })
      .safeParse(input);
    if (!parsed.success)
      throw new BadRequestException("Invalid pagination parameters");
    this.limit = parsed.data.limit ?? max;
    if (parsed.data.cursor) {
      try {
        const [cursorScope, id, timestamp] = cursorShape.parse(
          decodeCursor(scope, parsed.data.cursor),
        );
        if (cursorScope !== scope) throw new Error();
        this.after = { id, timestamp };
      } catch {
        throw new BadRequestException("Invalid pagination cursor");
      }
    }
  }

  get take() {
    return this.limit + 1;
  }

  get prisma() {
    return {
      take: this.take,
      ...(this.after ? { cursor: { id: this.after.id }, skip: 1 } : {}),
    };
  }

  finish<T extends { id: string; pageTimestamp?: string }>(rows: T[]) {
    if (rows.length > this.limit) {
      const { id, pageTimestamp } = rows[this.limit - 1];
      this.next = encodeCursor(
        this.scope,
        pageTimestamp ? [this.scope, id, pageTimestamp] : [this.scope, id],
      );
    }
    return rows.slice(0, this.limit);
  }
}

export async function paginated<T>(
  scope: string,
  query: { limit?: unknown; cursor?: unknown },
  response: PageResponse,
  read: (page: Page) => Promise<T>,
) {
  const page = new Page(scope, query);
  const data = await read(page);
  if (page.next) response.setHeader("X-Next-Cursor", page.next);
  return data;
}
