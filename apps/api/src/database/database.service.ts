import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import { SerialTransactionPg } from "./serial-transaction-pg";
import { PrismaClient, type Prisma } from "../generated/prisma/client.js";
import { requestContextSchema, type RequestContext } from "./request-context";

export const DATABASE_URL = Symbol("DATABASE_URL");

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly prisma: PrismaClient;

  constructor(@Inject(DATABASE_URL) databaseUrl: string) {
    this.prisma = new PrismaClient({
      adapter: new SerialTransactionPg({ connectionString: databaseUrl }),
    });
  }

  async withRequestTransaction<T>(
    identity: RequestContext | null,
    work: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.withContext(identity, work);
  }

  withMatchingTransaction<T>(
    work: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.withContext(null, work, "matching");
  }

  withApplicationsTransaction<T>(
    work: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.withContext(null, work, "applications");
  }

  withContactsTransaction<T>(
    work: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.withContext(null, work, "contacts");
  }

  withAdminMailTransaction<T>(
    work: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.withContext(null, work, "adminMail");
  }

  withAccountPrivacyTransaction<T>(
    work: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.withContext(null, work, "accountPrivacy");
  }

  private async withContext<T>(
    identity: RequestContext | null,
    work: (transaction: Prisma.TransactionClient) => Promise<T>,
    worker?:
      "matching" | "applications" | "contacts" | "accountPrivacy" | "adminMail",
  ): Promise<T> {
    const context =
      identity === null ? null : requestContextSchema.parse(identity);

    return this.prisma.$transaction(
      async (transaction) => {
        const [role] = await transaction.$queryRaw<{ allowed: boolean }[]>`
        SELECT current_user = 'scoutly_app'
          AND session_user = 'scoutly_app'
          AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit)
          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid)
          AS allowed
        FROM pg_catalog.pg_roles r WHERE r.rolname = current_user
      `;
        if (!role?.allowed)
          throw new Error(
            "Database connection must use the restricted scoutly_app login",
          );

        await transaction.$queryRaw`
        SELECT
          pg_catalog.set_config('app.user_id', ${context?.userId ?? ""}, true),
          pg_catalog.set_config('app.role', ${context?.role ?? ""}, true),
          pg_catalog.set_config('app.college_id', ${context?.collegeId ?? ""}, true),
          pg_catalog.set_config('app.match_worker', ${worker === "matching" ? "on" : ""}, true),
          pg_catalog.set_config('app.application_worker', ${worker === "applications" ? "on" : ""}, true),
          pg_catalog.set_config('app.contact_worker', ${worker === "contacts" ? "on" : ""}, true),
          pg_catalog.set_config('app.admin_mail_worker', ${worker === "adminMail" ? "on" : ""}, true),
          pg_catalog.set_config('app.account_privacy_worker', ${worker === "accountPrivacy" ? "on" : ""}, true)
      `;

        return work(transaction);
      },
      worker === "matching"
        ? { isolationLevel: "RepeatableRead" }
        : worker === "adminMail"
          ? { timeout: 15000 }
          : undefined,
    );
  }

  async onModuleDestroy() {
    await this.prisma.$disconnect();
  }
}
