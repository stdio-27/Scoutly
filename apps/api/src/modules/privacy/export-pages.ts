import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
import {
  decodeCursor,
  encodeCursor,
  Page,
  type PageQuery,
} from "../../http-pagination";

const collections = z.enum([
  "consentRecords",
  "profileSkills",
  "projects",
  "imports",
  "applications",
  "openings",
  "contactRequests",
  "notifications",
  "safetyReports",
  "blocks",
]);
const continuation = z.partialRecord(collections, z.string().max(600));
type Collection = z.infer<typeof collections>;

export class ExportPages {
  private readonly scope: string;
  private readonly after: z.infer<typeof continuation> | undefined;
  private readonly next: z.infer<typeof continuation> = {};

  constructor(
    userId: string,
    private readonly query: PageQuery,
  ) {
    this.scope = "privacy-export:" + userId;
    new Page(this.scope, { limit: query.limit });
    if (query.cursor !== undefined) {
      try {
        const token = z
          .string()
          .regex(/^[\w-]+$/)
          .max(8192)
          .parse(query.cursor);
        this.after = continuation.parse(decodeCursor(this.scope, token));
      } catch {
        throw new BadRequestException("Invalid export cursor");
      }
    }
  }

  async read<T extends { id: string; pageTimestamp?: string }>(
    name: Collection,
    query: (page: Page) => Promise<T[]>,
  ) {
    const cursor = this.after?.[name];
    if (this.after && !cursor) return [];
    const page = new Page(this.scope + ":" + name, {
      limit: this.query.limit,
      cursor,
    });
    const rows = page.finish(await query(page));
    if (page.next) this.next[name] = page.next;
    return rows;
  }

  get nextCursor() {
    return Object.keys(this.next).length
      ? encodeCursor(this.scope, this.next)
      : null;
  }
}
