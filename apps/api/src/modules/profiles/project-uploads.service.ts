import {
  ConflictException,
  GoneException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { loadConfig } from "../../config";
import type { Prisma } from "../../generated/prisma/client";
import type { Student } from "./profiles.service";
import { ProjectStorage } from "./project-storage";

type Tx = Prisma.TransactionClient;

@Injectable()
export class ProjectUploadsService {
  private readonly config = loadConfig();
  constructor(private readonly storage: ProjectStorage) {}

  private async lock(tx: Tx, owner: Student) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"project-upload:" + owner.userId}, 0))`;
  }

  async reserve(
    tx: Tx,
    owner: Student,
    projectId: string,
    mimeType: string,
    byteSize: number,
  ) {
    await this.lock(tx, owner);
    const project = await tx.project.findFirst({
      where: { id: projectId, profile: { userId: owner.userId } },
      select: { id: true },
    });
    if (!project) throw new NotFoundException("Project not found");
    const active = {
      OR: [{ expiresAt: { gt: new Date() } }, { objectKey: { not: null } }],
    };
    const studentCount = await tx.projectUpload.count({
      where: { ...active, userId: owner.userId },
    });
    const projectCount = await tx.projectUpload.count({
      where: { ...active, projectId },
    });
    if (
      studentCount >= this.config.STUDENT_UPLOAD_LIMIT ||
      projectCount >= this.config.PROJECT_UPLOAD_LIMIT
    )
      throw new ConflictException("Project image upload limit reached");
    const record = await tx.projectUpload.create({
      data: {
        userId: owner.userId,
        collegeId: owner.collegeId,
        projectId,
        mimeType,
        byteSize,
        expiresAt: new Date(Date.now() + 300_000),
      },
    });
    return {
      id: record.id,
      url: await this.storage.signUpload(
        "pending/" + record.id,
        mimeType,
        byteSize,
      ),
    };
  }

  async complete(tx: Tx, owner: Student, projectId: string, id: string) {
    await this.lock(tx, owner);
    const upload = await tx.projectUpload.findFirst({
      where: { id, userId: owner.userId, projectId },
    });
    if (!upload) throw new NotFoundException("Upload not found");
    if (upload.objectKey)
      return { url: await this.storage.signRead(upload.objectKey) };
    if (+upload.expiresAt <= Date.now())
      throw new GoneException("Upload has expired");
    const key = "project-images/" + id + ".webp";
    await this.storage.verify(
      "pending/" + id,
      key,
      upload.mimeType,
      upload.byteSize,
    );
    await tx.projectUpload.update({ where: { id }, data: { objectKey: key } });
    await tx.$executeRaw`UPDATE public.projects
      SET media = (CASE WHEN jsonb_typeof(media) = 'array' THEN media ELSE '[]'::jsonb END)
        || jsonb_build_array(${key}::text), updated_at = now()
      WHERE id = ${projectId}::uuid`;
    await tx.auditLog.createMany({
      data: {
        actorUserId: owner.userId,
        collegeId: owner.collegeId,
        action: "attach_image",
        resourceType: "project",
        resourceId: projectId,
      },
    });
    return { url: await this.storage.signRead(key) };
  }
}
