import { Module } from "@nestjs/common";
import { ContactsModule } from "../contacts/contacts.module";
import { OpeningsModule } from "../openings/openings.module";
import { ProfilesModule } from "../profiles/profiles.module";
import { RecruitersModule } from "../recruiters/recruiters.module";
import { SafetyController } from "./safety.controller";
import { SafetyService } from "./safety.service";

@Module({
  imports: [ContactsModule, OpeningsModule, ProfilesModule, RecruitersModule],
  controllers: [SafetyController],
  providers: [SafetyService],
  exports: [SafetyService],
})
export class SafetyModule {}
