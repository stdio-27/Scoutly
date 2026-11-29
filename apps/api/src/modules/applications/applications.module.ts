import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { MatchingModule } from "../matching/matching.module";
import { OpeningsModule } from "../openings/openings.module";
import { ProfilesModule } from "../profiles/profiles.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { ApplicationJobsService } from "./application-jobs.service";
import { ApplicationsService } from "./applications.service";

@Module({
  imports: [
    DatabaseModule,
    MatchingModule,
    OpeningsModule,
    ProfilesModule,
    NotificationsModule,
  ],
  providers: [ApplicationJobsService, ApplicationsService],
  exports: [ApplicationJobsService, ApplicationsService],
})
export class ApplicationsModule {}
