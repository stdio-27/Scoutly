import "reflect-metadata";
import { OpeningsModule } from "./modules/openings/openings.module";
import { DiscoveryModule } from "./modules/discovery/discovery.module";
import { AdminModule } from "./modules/admin/admin.module";
import { RecruitersModule } from "./modules/recruiters/recruiters.module";
import { Module } from "@nestjs/common";
import { GitHubModule } from "./modules/github/github.module";
import { AuthModule } from "./modules/auth/auth.module";
import { HealthController } from "./health.controller";
import { MatchingModule } from "./modules/matching/matching.module";

@Module({
  imports: [
    AuthModule,
    GitHubModule,
    RecruitersModule,
    AdminModule,
    DiscoveryModule,
    OpeningsModule,
    MatchingModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
