import "reflect-metadata";
import { AdminModule } from "./modules/admin/admin.module";
import { RecruitersModule } from "./modules/recruiters/recruiters.module";
import { Module } from "@nestjs/common";
import { GitHubModule } from "./modules/github/github.module";
import { AuthModule } from "./modules/auth/auth.module";
import { HealthController } from "./health.controller";

@Module({
  imports: [AuthModule, GitHubModule, RecruitersModule, AdminModule],
  controllers: [HealthController],
})
export class AppModule {}
