import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { MatchingModule } from "../matching/matching.module";
import { OpeningsModule } from "../openings/openings.module";
import { ProfilesModule } from "../profiles/profiles.module";
import { ApplicationJobsService } from "./application-jobs.service";
import { ApplicationsController } from "./applications.controller";
import { ApplicationsService } from "./applications.service";

@Module({
  imports: [DatabaseModule, MatchingModule, OpeningsModule, ProfilesModule],
  controllers: [ApplicationsController],
  providers: [ApplicationJobsService, ApplicationsService],
  exports: [ApplicationJobsService],
})
export class ApplicationsModule {}
