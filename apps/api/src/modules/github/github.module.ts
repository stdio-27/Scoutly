import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { ProfilesModule } from "../profiles/profiles.module";
import { GitHubClient, HttpGitHubClient } from "./github-client";
import { GitHubImportService } from "./github-import.service";
import { GitHubController } from "./github.controller";

@Module({
  imports: [DatabaseModule, ProfilesModule],
  controllers: [GitHubController],
  providers: [
    GitHubImportService,
    { provide: GitHubClient, useClass: HttpGitHubClient },
  ],
  exports: [GitHubImportService],
})
export class GitHubModule {}
