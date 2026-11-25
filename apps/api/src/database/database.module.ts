import { Module } from "@nestjs/common";
import { loadConfig } from "../config";
import { DATABASE_URL, DatabaseService } from "./database.service";

@Module({
  providers: [
    { provide: DATABASE_URL, useFactory: () => loadConfig().DATABASE_URL },
    DatabaseService,
  ],
  exports: [DatabaseService],
})
export class DatabaseModule {}
