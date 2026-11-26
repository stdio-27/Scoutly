import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { AuthModule } from "../auth/auth.module";
import { RecruitersModule } from "../recruiters/recruiters.module";
import { AdminController } from "./admin.controller";
import { AdminMailService } from "./admin-mail.service";
import { AdminService } from "./admin.service";

@Module({
  imports: [DatabaseModule, AuthModule, RecruitersModule],
  controllers: [AdminController],
  providers: [AdminService, AdminMailService],
  exports: [AdminMailService],
})
export class AdminModule {}
