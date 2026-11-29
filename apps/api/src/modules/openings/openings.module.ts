import { Module } from "@nestjs/common";
import { ProfilesModule } from "../profiles/profiles.module";
import { RecruitersModule } from "../recruiters/recruiters.module";
import { OpeningsService } from "./openings.service";

@Module({
  imports: [ProfilesModule, RecruitersModule],
  providers: [OpeningsService],
  exports: [OpeningsService],
})
export class OpeningsModule {}
