import { Module } from "@nestjs/common";
import { ProfileDepartmentService } from "./profile-department.service";

@Module({
  providers: [ProfileDepartmentService],
  exports: [ProfileDepartmentService],
})
export class ProfilesModule {}
