import "reflect-metadata";
import { Module } from "@nestjs/common";
import { GitHubModule } from "./modules/github/github.module";
import { AuthModule } from "./modules/auth/auth.module";
import { HealthController } from "./health.controller";

@Module({
  imports: [AuthModule, GitHubModule],
  controllers: [HealthController],
})
export class AppModule {}
