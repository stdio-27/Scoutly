import { ProjectStorage } from "./project-storage";
import { ProjectUploadsService } from "./project-uploads.service";
import { ProjectUploadsController } from "./project-uploads.controller";
import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { ProfileDepartmentService } from "./profile-department.service";
import { ProfilesController } from "./profiles.controller";
import { ProfilesService } from "./profiles.service";

@Module({
  imports: [DatabaseModule],
  controllers: [ProfilesController, ProjectUploadsController],
  providers: [
    ProfileDepartmentService,
    ProfilesService,
    ProjectStorage,
    ProjectUploadsService,
  ],
  exports: [ProfileDepartmentService, ProfilesService, ProjectStorage],
})
export class ProfilesModule {}
