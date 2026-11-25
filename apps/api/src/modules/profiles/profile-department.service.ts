import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client";

@Injectable()
export class ProfileDepartmentService {
  async findDepartment(tx: Prisma.TransactionClient, userId: string) {
    const profile = await tx.studentProfile.findUnique({
      where: { userId },
      select: { department: true },
    });
    return profile?.department ?? null;
  }

  async confirmDepartment(
    tx: Prisma.TransactionClient,
    userId: string,
    collegeId: string,
    department: string,
  ) {
    await tx.studentProfile.upsert({
      where: { userId },
      update: { department },
      create: { userId, collegeId, handle: "student-" + userId, department },
    });
  }
}
