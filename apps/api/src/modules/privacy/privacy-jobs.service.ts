import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../../database/database.service";
import { ProjectStorage } from "../profiles/project-storage";

@Injectable()
export class PrivacyJobsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly storage: ProjectStorage,
  ) {}

  async purge(userId: string) {
    const uploads = await this.database.withAccountPrivacyTransaction(
      (tx) => tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM scoutly_context.due_account_uploads(${userId}::uuid) AS id
    `,
    );
    for (const { id } of uploads) await this.storage.purgeUpload(id);
    return this.database.withAccountPrivacyTransaction(async (tx) => {
      const [record] = await tx.$queryRaw<{ purged: boolean }[]>`
        SELECT scoutly_context.complete_account_purge(${userId}::uuid) AS purged
      `;
      return record.purged;
    });
  }

  async sweep() {
    const due = await this.database.withAccountPrivacyTransaction(
      (tx) => tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM scoutly_context.due_account_deletions() AS id
    `,
    );
    let failed = false;
    for (const { id } of due) {
      try {
        await this.purge(id);
      } catch {
        failed = true;
      }
    }
    if (failed) throw new Error("One or more account purges need retry");
  }
}
