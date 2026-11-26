import { Module } from "@nestjs/common";
import { ProfilesModule } from "../profiles/profiles.module";
import { RecruitersController } from "./recruiters.controller";
import { RecruitersService } from "./recruiters.service";

@Module({
  imports: [ProfilesModule],
  controllers: [RecruitersController],
  providers: [RecruitersService],
  exports: [RecruitersService],
})
export class RecruitersModule {}
