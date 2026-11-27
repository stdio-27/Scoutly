import { Module } from "@nestjs/common";
import { ProfilesModule } from "../profiles/profiles.module";
import { RecruitersModule } from "../recruiters/recruiters.module";
import { OpeningsController } from "./openings.controller";
import { OpeningsService } from "./openings.service";

@Module({
  imports: [ProfilesModule, RecruitersModule],
  controllers: [OpeningsController],
  providers: [OpeningsService],
  exports: [OpeningsService],
})
export class OpeningsModule {}
