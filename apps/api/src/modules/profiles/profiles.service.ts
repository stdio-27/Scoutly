import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { Prisma } from "../../generated/prisma/client";
import type { RequestContext } from "../../database/request-context";
import {
  completeness,
  normalizeSkill,
  type profileInput,
  type projectInput,
} from "./profile-input";

export type Student = Extract<RequestContext, { collegeId: string }>;
type Tx = Prisma.TransactionClient;
const profileLinks = { skills: { include: { skill: true } } } as const;
const projectLinks = profileLinks;

function projectView(
  project: Prisma.ProjectGetPayload<{ include: typeof projectLinks }>,
) {
  const {
    id,
    title,
    description,
    techStack,
    repoUrl,
    demoUrl,
    status,
    skills,
  } = project;
  return {
    id,
    title,
    description,
    techStack,
    repoUrl,
    demoUrl,
    status,
    skills: skills.map(({ skill }) => skill.name).sort(),
  };
}

@Injectable()
export class ProfilesService {
  private ensureProfile(tx: Tx, owner: Student) {
    return tx.studentProfile.upsert({
      where: { userId: owner.userId },
      update: {},
      create: {
        userId: owner.userId,
        collegeId: owner.collegeId,
        handle: "student-" + owner.userId,
      },
    });
  }

  private async resolveSkills(tx: Tx, values: string[]) {
    const unique = new Map(
      values.map(normalizeSkill).map((skill) => [skill.slug, skill]),
    );
    if (unique.size === 0) return [];
    const entries = [...unique.values()].sort((a, b) =>
      a.slug.localeCompare(b.slug),
    );
    await tx.skill.createMany({ data: entries, skipDuplicates: true });
    return tx.skill.findMany({
      where: { slug: { in: [...unique.keys()] } },
      select: { id: true },
    });
  }

  private async audit(
    tx: Tx,
    owner: Student,
    action: string,
    resourceType: string,
    resourceId: string,
  ) {
    await tx.auditLog.createMany({
      data: {
        actorUserId: owner.userId,
        collegeId: owner.collegeId,
        action,
        resourceType,
        resourceId,
      },
    });
  }

  async getProfile(tx: Tx, owner: Student, auditView = true) {
    const profile = await tx.studentProfile.findUnique({
      where: { userId: owner.userId },
      include: profileLinks,
    });
    if (!profile)
      return {
        handle: "",
        headline: "",
        bio: "",
        department: null,
        graduationYear: null,
        visibility: "hidden" as const,
        skills: [],
        completeness: 0,
      };

    const {
      handle,
      headline,
      bio,
      department,
      graduationYear,
      visibility,
      skills,
    } = profile;
    const view = {
      handle,
      headline,
      bio,
      department,
      graduationYear,
      visibility,
      skills: skills.map(({ skill }) => skill.name).sort(),
    };
    const published = await tx.project.count({
      where: { profileId: profile.id, status: "published" },
    });
    if (auditView) await this.audit(tx, owner, "view", "profile", profile.id);
    return { ...view, completeness: completeness(view, published > 0) };
  }

  async saveProfile(
    tx: Tx,
    owner: Student,
    input: z.infer<typeof profileInput>,
  ) {
    const { skills, ...fields } = input;
    let profile;
    try {
      profile = await tx.studentProfile.upsert({
        where: { userId: owner.userId },
        update: fields,
        create: { ...fields, userId: owner.userId, collegeId: owner.collegeId },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        throw new ConflictException("This handle is already in use");
      throw error;
    }
    const resolved = await this.resolveSkills(tx, skills);
    await tx.profileSkill.deleteMany({ where: { profileId: profile.id } });
    await tx.profileSkill.createMany({
      data: resolved.map(({ id }) => ({
        profileId: profile.id,
        skillId: id,
        collegeId: owner.collegeId,
      })),
    });
    await this.audit(tx, owner, "update", "profile", profile.id);
    return this.getProfile(tx, owner, false);
  }

  async listProjects(tx: Tx, owner: Student) {
    const projects = await tx.project.findMany({
      where: { profile: { userId: owner.userId } },
      include: projectLinks,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    });
    return projects.map(projectView);
  }

  private async findProject(tx: Tx, owner: Student, id: string) {
    const project = await tx.project.findFirst({
      where: { id, profile: { userId: owner.userId } },
      include: projectLinks,
    });
    if (!project) throw new NotFoundException("Project not found");
    return project;
  }

  async getProject(tx: Tx, owner: Student, id: string) {
    return projectView(await this.findProject(tx, owner, id));
  }

  async saveProject(
    tx: Tx,
    owner: Student,
    input: z.infer<typeof projectInput>,
    id?: string,
  ) {
    const { skills, ...fields } = input;
    const existing = id ? await this.findProject(tx, owner, id) : null;
    const profileId =
      existing?.profileId ?? (await this.ensureProfile(tx, owner)).id;
    const project = existing
      ? await tx.project.update({
          where: { id: existing.id, profileId },
          data: fields,
        })
      : await tx.project.create({
          data: { ...fields, profileId, collegeId: owner.collegeId },
        });
    const resolved = await this.resolveSkills(tx, skills);
    if (existing)
      await tx.projectSkill.deleteMany({ where: { projectId: project.id } });
    await tx.projectSkill.createMany({
      data: resolved.map(({ id }) => ({
        projectId: project.id,
        skillId: id,
        collegeId: owner.collegeId,
      })),
    });
    await this.audit(
      tx,
      owner,
      existing ? "update" : "create",
      "project",
      project.id,
    );
    return this.getProject(tx, owner, project.id);
  }

  async deleteProject(tx: Tx, owner: Student, id: string) {
    const project = await this.findProject(tx, owner, id);
    await tx.project.delete({ where: { id, profileId: project.profileId } });
    await this.audit(tx, owner, "delete", "project", id);
  }

  findSkills(tx: Tx, query: string) {
    const { name, slug } = normalizeSkill(query);
    return tx.skill.findMany({
      where: {
        OR: [
          { slug: { startsWith: slug } },
          { name: { contains: name, mode: "insensitive" } },
        ],
      },
      select: { name: true, slug: true },
      orderBy: [{ name: "asc" }, { slug: "asc" }],
      take: 10,
    });
  }

  async publicProfile(tx: Tx, handle: string) {
    const [row] = await tx.$queryRaw<{ profile: unknown }[]>`
      SELECT scoutly_profiles.view_public_profile(${handle}) AS profile
    `;
    if (!row?.profile) throw new NotFoundException("Profile not found");
    return row.profile;
  }
}
