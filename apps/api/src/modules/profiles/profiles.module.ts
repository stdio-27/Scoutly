import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { ProfileDepartmentService } from "./profile-department.service";
import { ProfilesController } from "./profiles.controller";
import { ProfilesService } from "./profiles.service";

@Module({
  imports: [DatabaseModule],
  controllers: [ProfilesController],
  providers: [ProfileDepartmentService, ProfilesService],
  exports: [ProfileDepartmentService],
})
export class ProfilesModule {}
