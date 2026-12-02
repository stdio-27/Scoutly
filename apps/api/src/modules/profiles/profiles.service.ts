import type { Page } from "../../http-pagination";
import type { ExportPages } from "../privacy/export-pages";
import type { Repository } from "../github/github-client";
import { ProjectStorage } from "./project-storage";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { loadConfig } from "../../config";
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

async function imageUrls(storage: ProjectStorage, media: unknown) {
  const keys = z
    .array(z.string().regex(/^project-images\/[a-f0-9-]{36}\.webp$/))
    .safeParse(media);
  return keys.success
    ? Promise.all(keys.data.map((key) => storage.signRead(key)))
    : [];
}

async function projectView(
  storage: ProjectStorage,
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
    source: project.source,
    images: await imageUrls(storage, project.media),
    suggestedSkills:
      z
        .object({ suggestedSkills: z.array(z.string()) })
        .safeParse(project.githubMetadata).data?.suggestedSkills ?? [],
    skills: skills.map(({ skill }) => skill.name).sort(),
  };
}

@Injectable()
export class ProfilesService {
  async exportOwnProfile(tx: Tx, userId: string, pages: ExportPages) {
    const profile = await tx.studentProfile.findUnique({
      where: { userId },
      select: {
        id: true,
        handle: true,
        headline: true,
        bio: true,
        department: true,
        graduationYear: true,
        visibility: true,
      },
    });
    const skills = profile
      ? await pages.read("profileSkills", (page) =>
          tx.profileSkill.findMany({
            ...page.prisma,
            orderBy: { id: "asc" },
            where: { profileId: profile.id },
            select: { id: true, skill: { select: { name: true } } },
          }),
        )
      : [];
    const projects = profile
      ? await pages.read("projects", (page) =>
          tx.project.findMany({
            ...page.prisma,
            orderBy: { id: "asc" },
            where: { profileId: profile.id },
            select: {
              id: true,
              title: true,
              description: true,
              status: true,
              repoUrl: true,
              demoUrl: true,
              techStack: true,
              githubRepoId: true,
              githubOwner: true,
              createdAt: true,
              media: true,
              skills: { select: { skill: { select: { name: true } } } },
            },
          }),
        )
      : [];
    const imports = await pages.read("imports", (page) =>
      tx.importConnection.findMany({
        ...page.prisma,
        orderBy: { id: "asc" },
        where: { userId },
        select: {
          id: true,
          provider: true,
          githubLogin: true,
          externalAccountId: true,
          createdAt: true,
        },
      }),
    );
    return {
      profile: profile && {
        handle: profile.handle,
        headline: profile.headline,
        bio: profile.bio,
        department: profile.department,
        graduationYear: profile.graduationYear,
        visibility: profile.visibility,
        skills: skills.map(({ skill }) => ({ skill })),
        projects,
      },
      imports: imports.map(
        ({ provider, githubLogin, externalAccountId, createdAt }) => ({
          provider,
          githubLogin,
          externalAccountId,
          createdAt,
        }),
      ),
    };
  }
  private readonly config = loadConfig();
  constructor(private readonly storage: ProjectStorage) {}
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

  async resolveSkills(tx: Tx, values: string[], create = true) {
    const unique = new Map(
      values.map(normalizeSkill).map((skill) => [skill.slug, skill]),
    );
    if (unique.size === 0) return new Map<string, string>();
    const aliases = await tx.skillAlias.findMany({
      where: { slug: { in: [...unique.keys()] } },
      select: { slug: true, skillId: true },
    });
    for (const { slug } of aliases) unique.delete(slug);
    const entries = [...unique.values()].sort((a, b) =>
      a.slug.localeCompare(b.slug),
    );
    if (create && entries.length)
      await tx.skill.createMany({ data: entries, skipDuplicates: true });
    const direct = await tx.skill.findMany({
      where: { slug: { in: [...unique.keys()] } },
      select: { id: true, slug: true },
    });
    return new Map([
      ...aliases.map(({ slug, skillId }) => [slug, skillId] as const),
      ...direct.map(({ slug, id }) => [slug, id] as const),
    ]);
  }

  matchingProfile(tx: Tx, identity: { userId: string } | { id: string }) {
    return tx.studentProfile.findUnique({
      where: identity,
      select: {
        id: true,
        graduationYear: true,
        department: true,
        matchRevision: true,
      },
    });
  }

  async lockApplicationProfile(tx: Tx, userId: string) {
    const [profile] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM public.student_profiles WHERE user_id = ${userId}::uuid FOR UPDATE
    `;
    return profile;
  }

  async lockApplicationProjects(tx: Tx, userId: string, projectIds: string[]) {
    await tx.$queryRaw`
      SELECT p.id
      FROM public.projects p
      JOIN public.student_profiles sp ON sp.id = p.profile_id AND sp.college_id = p.college_id
      WHERE sp.user_id = ${userId}::uuid AND p.id = ANY(${projectIds}::uuid[])
      ORDER BY p.id
      FOR SHARE OF p
    `;
  }

  async matchingCanonicalSkills(tx: Tx, slugs: string[]) {
    const where = { slug: { in: [...new Set(slugs)] } };
    const direct = await tx.skill.findMany({
      where,
      select: { id: true, name: true, slug: true },
    });
    const aliases = await tx.skillAlias.findMany({
      where,
      select: { slug: true, skill: { select: { id: true, name: true } } },
    });
    return new Map([
      ...direct.map(
        (skill) => [skill.slug, { id: skill.id, name: skill.name }] as const,
      ),
      ...aliases.map(({ slug, skill }) => [slug, skill] as const),
    ]);
  }

  matchingEvidence(tx: Tx, profileId: string) {
    return tx.studentProfile.findUnique({
      where: { id: profileId },
      select: {
        id: true,
        handle: true,
        collegeId: true,
        department: true,
        graduationYear: true,
        matchRevision: true,
        user: {
          select: {
            status: true,
            importConnections: {
              where: { provider: "github" },
              select: { externalAccountId: true, githubLogin: true },
            },
          },
        },
        college: { select: { status: true, name: true } },
        skills: { select: { skill: { select: { slug: true } } } },
        projects: {
          where: { status: "published" },
          orderBy: { id: "asc" },
          select: {
            id: true,
            title: true,
            description: true,
            repoUrl: true,
            demoUrl: true,
            source: true,
            githubRepoId: true,
            githubOwner: true,
            githubMetadata: true,
            skills: { select: { skill: { select: { slug: true } } } },
          },
        },
      },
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
      data: [...new Set(resolved.values())].map((id) => ({
        profileId: profile.id,
        skillId: id,
        collegeId: owner.collegeId,
      })),
    });
    await this.audit(tx, owner, "update", "profile", profile.id);
    return this.getProfile(tx, owner, false);
  }

  async listProjects(tx: Tx, owner: Student, page: Page) {
    const projects = page.finish(
      await tx.project.findMany({
        ...page.prisma,
        where: { profile: { userId: owner.userId } },
        include: projectLinks,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      }),
    );
    return Promise.all(
      projects.map((project) => projectView(this.storage, project)),
    );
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
    return projectView(this.storage, await this.findProject(tx, owner, id));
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
    const resolved = new Set((await this.resolveSkills(tx, skills)).values());
    if (resolved.size > this.config.PROJECT_SKILL_LIMIT)
      throw new BadRequestException(
        "A project can have at most " +
          this.config.PROJECT_SKILL_LIMIT +
          " skills.",
      );
    if (existing)
      await tx.projectSkill.deleteMany({ where: { projectId: project.id } });
    await tx.projectSkill.createMany({
      data: [...resolved].map((id) => ({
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

  async recruiterProfile(
    tx: Tx,
    recruiterId: string,
    handle: string,
    optedIn: boolean,
  ) {
    const profile = await tx.studentProfile.findUnique({
      where: {
        handle,
        visibility: { in: ["public", "recruiters_only"] },
        college: {
          status: "active",
          ...(optedIn ? { recruiterDiscoveryOptIn: true } : {}),
        },
      },
      select: {
        id: true,
        collegeId: true,
        handle: true,
        headline: true,
        bio: true,
        department: true,
        graduationYear: true,
        skills: { select: { skill: { select: { name: true } } } },
        projects: {
          where: { status: "published" },
          select: { id: true, title: true, description: true },
        },
      },
    });
    if (!profile) throw new NotFoundException("Profile not found");
    const { id, collegeId, skills, ...data } = profile;
    await tx.auditLog.createMany({
      data: {
        actorUserId: recruiterId,
        collegeId,
        action: "view",
        resourceType: "profile",
        resourceId: id,
      },
    });
    return { ...data, skills: skills.map(({ skill }) => skill.name) };
  }

  async publicProfile(tx: Tx, handle: string) {
    const [row] = await tx.$queryRaw<{ profile: unknown }[]>`
      SELECT scoutly_profiles.view_public_profile(${handle}) AS profile
    `;
    if (!row?.profile) throw new NotFoundException("Profile not found");
    const { projects, ...profile } = z
      .object({
        projects: z.array(z.looseObject({ media: z.unknown().optional() })),
      })
      .loose()
      .parse(row.profile);
    return {
      ...profile,
      projects: await Promise.all(
        projects.map(async ({ media, ...project }) => ({
          ...project,
          images: await imageUrls(this.storage, media),
        })),
      ),
    };
  }

  async createGitHubDraft(
    tx: Tx,
    owner: Student,
    repo: Repository,
    languages: string[],
  ) {
    const { id: profileId } = await this.ensureProfile(tx, owner);
    const suggestedSkills = [
      ...new Set(
        [repo.language, ...languages, ...repo.topics].filter(
          (value): value is string => Boolean(value),
        ),
      ),
    ].slice(0, 20);
    const result = await tx.project.createManyAndReturn({
      select: { id: true },
      skipDuplicates: true,
      data: {
        profileId,
        collegeId: owner.collegeId,
        title: repo.name.slice(0, 120),
        description: (repo.description ?? "").slice(0, 3000),
        repoUrl: repo.html_url,
        techStack: languages.slice(0, 20),
        source: "github",
        status: "draft",
        githubRepoId: String(repo.id),
        githubOwner: repo.owner.login,
        githubMetadata: {
          ownerId: String(repo.owner.id),
          stars: repo.stargazers_count,
          pushedAt: repo.pushed_at,
          fork: repo.fork,
          archived: repo.archived,
          topics: repo.topics,
          suggestedSkills,
          verifiedLanguages: [
            ...new Set(
              [repo.language, ...languages].filter((value): value is string =>
                Boolean(value),
              ),
            ),
          ].slice(0, 100),
          verifiedRepoUrl: repo.html_url,
        },
      },
    });
    if (result[0])
      await this.audit(tx, owner, "github_import", "project", result[0].id);
    return result.length;
  }

  async deleteGitHubDrafts(tx: Tx, owner: Student) {
    await tx.project.deleteMany({
      where: {
        source: "github",
        status: "draft",
        profile: { userId: owner.userId },
      },
    });
  }
}
