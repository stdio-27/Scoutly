import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { OpeningsModule } from "../openings/openings.module";
import { ProfilesModule } from "../profiles/profiles.module";
import { MatchingController } from "./matching.controller";
import { MatchingService } from "./matching.service";

@Module({
  imports: [DatabaseModule, OpeningsModule, ProfilesModule],
  controllers: [MatchingController],
  providers: [MatchingService],
  exports: [MatchingService],
})
export class MatchingModule {}
