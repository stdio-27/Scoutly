import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { ApplicationsModule } from "../applications/applications.module";
import { AuthModule } from "../auth/auth.module";
import { ContactsModule } from "../contacts/contacts.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { OpeningsModule } from "../openings/openings.module";
import { ProfilesModule } from "../profiles/profiles.module";
import { SafetyModule } from "../safety/safety.module";
import { PrivacyJobsService } from "./privacy-jobs.service";
import { PrivacyController } from "./privacy.controller";
import { PrivacyService } from "./privacy.service";

@Module({
  imports: [
    ApplicationsModule,
    AuthModule,
    ContactsModule,
    DatabaseModule,
    NotificationsModule,
    OpeningsModule,
    ProfilesModule,
    SafetyModule,
  ],
  controllers: [PrivacyController],
  providers: [PrivacyService, PrivacyJobsService],
  exports: [PrivacyJobsService],
})
export class PrivacyModule {}
