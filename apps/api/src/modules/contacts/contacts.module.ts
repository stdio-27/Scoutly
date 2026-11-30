import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { EventsModule } from "../../events/events.module";
import { ApplicationsController } from "../applications/applications.controller";
import { ApplicationsModule } from "../applications/applications.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { OpeningsController } from "../openings/openings.controller";
import { OpeningsModule } from "../openings/openings.module";
import { RecruitersModule } from "../recruiters/recruiters.module";
import { ContactJobsService } from "./contact-jobs.service";
import { ContactWorkflowService } from "./contact-workflow.service";
import { ContactsController } from "./contacts.controller";
import { ContactsService } from "./contacts.service";

@Module({
  imports: [
    ApplicationsModule,
    DatabaseModule,
    EventsModule,
    NotificationsModule,
    OpeningsModule,
    RecruitersModule,
  ],
  controllers: [ApplicationsController, OpeningsController, ContactsController],
  providers: [ContactsService, ContactWorkflowService, ContactJobsService],
  exports: [ContactJobsService, ContactsService, ContactWorkflowService],
})
export class ContactsModule {}
