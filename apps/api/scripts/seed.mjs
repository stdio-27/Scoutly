import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { NestFactory } from "@nestjs/core";
import { SerialTransactionPg } from "../dist/database/serial-transaction-pg.js";
import { AppModule } from "../dist/app.module.js";
import { loadConfig } from "../dist/config.js";
import { PrismaClient } from "../dist/generated/prisma/client.js";
import { AuthService } from "../dist/modules/auth/auth.service.js";
import { ProfilesService } from "../dist/modules/profiles/profiles.service.js";
import { OpeningsService } from "../dist/modules/openings/openings.service.js";
import { ApplicationsService } from "../dist/modules/applications/applications.service.js";
import { ContactWorkflowService } from "../dist/modules/contacts/contact-workflow.service.js";
import { MatchingService } from "../dist/modules/matching/matching.service.js";
import { NotificationsService } from "../dist/modules/notifications/notifications.service.js";
import { ProjectStorage } from "../dist/modules/profiles/project-storage.js";
import { openingInput } from "../dist/modules/openings/opening-input.js";

const envFile = new URL("../../../.env", import.meta.url);
if (process.env.SEED_ALLOW !== "1" || process.env.NODE_ENV === "production")
  throw new Error("Demo data requires SEED_ALLOW=1 outside production.");
if (existsSync(envFile)) process.loadEnvFile(envFile);
if (process.env.NODE_ENV === "production")
  throw new Error("Demo data requires SEED_ALLOW=1 outside production.");
if (!process.env.SEED_DATABASE_URL)
  throw new Error(
    "Set SEED_DATABASE_URL to the dedicated demo database connection.",
  );

const config = loadConfig();
const admin = new URL(process.env.SEED_DATABASE_URL);
const runtime = new URL(config.DATABASE_URL);
if (admin.host !== runtime.host || admin.pathname !== runtime.pathname)
  throw new Error(
    "Seed and runtime connections must point to the same database.",
  );

function seedId(label) {
  const hash = createHash("sha256")
    .update("scoutly-demo-v1/" + label)
    .digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

const label = (kind, n) => "seed-" + kind + "-" + (n + 1);
const students = Array.from({ length: 30 }, (_, i) => label("student", i));
const recruiters = Array.from({ length: 6 }, (_, i) => label("recruiter", i));
const organizations = Array.from({ length: 3 }, (_, i) =>
  label("organization", i),
);
const actors = [...students, ...recruiters];
const emails = actors.map((name) => name + "@seed.invalid");
const accounts = actors.map(seedId);
const orgIds = organizations.map(seedId);
const verified = new Date("2026-01-01T00:00:00.000Z");
const seedAccount = { in: accounts };
const seedOrg = { in: orgIds };
const prisma = new PrismaClient({
  adapter: new SerialTransactionPg({ connectionString: admin.href }),
});
const app = await NestFactory.createApplicationContext(AppModule, {
  logger: false,
  abortOnError: false,
});

async function asActor(tx, actor, work) {
  await tx.$executeRaw`SET LOCAL ROLE scoutly_app`;
  await tx.$queryRaw`SELECT set_config('app.user_id',${actor.userId},true),
      set_config('app.role',${actor.role},true),set_config('app.college_id',${actor.collegeId ?? ""},true)`;
  const result = await work();
  await tx.$executeRaw`SET LOCAL ROLE NONE`;
  return result;
}

async function counts(tx) {
  const openings = { organizationId: seedOrg };
  const profile = { userId: seedAccount };
  return {
    students: await tx.user.count({
      where: { id: seedAccount, role: "student" },
    }),
    approvedRecruiters: await tx.recruiter.count({
      where: { userId: seedAccount, approvalStatus: "approved" },
    }),
    pendingRecruiters: await tx.recruiter.count({
      where: { userId: seedAccount, approvalStatus: "pending" },
    }),
    organizations: await tx.organization.count({ where: { id: seedOrg } }),
    projects: await tx.project.count({ where: { profile } }),
    openings: await tx.opening.count({ where: openings }),
    applications: await tx.application.count({
      where: { studentProfile: profile, opening: openings },
    }),
    contacts: await tx.contactRequest.count({
      where: { studentUserId: seedAccount, recruiterUserId: seedAccount },
    }),
    matches: await tx.matchResult.count({
      where: { studentProfile: profile, opening: openings },
    }),
  };
}

async function writeDemo(tx) {
  const college = await tx.college.findUniqueOrThrow({
    where: { slug: "nit-silchar" },
  });
  const profiles = app.get(ProfilesService);
  const openingsService = app.get(OpeningsService);
  const applications = app.get(ApplicationsService);
  const workflow = app.get(ContactWorkflowService);
  const auth = app.get(AuthService);
  const notifications = app.get(NotificationsService);
  const identity = (name, role) => ({
    userId: seedId(name),
    role,
    collegeId: role === "student" ? college.id : null,
  });
  for (const [i, name] of actors.entries()) {
    const actor = identity(name, i < students.length ? "student" : "recruiter");
    await tx.user.create({
      data: {
        id: actor.userId,
        email: emails[i],
        role: actor.role,
        collegeId: actor.collegeId,
        emailVerifiedAt: verified,
        adultDeclaredAt: verified,
      },
    });
  }
  for (const [i, name] of organizations.entries()) {
    await tx.organization.create({
      data: {
        id: orgIds[i],
        name,
        website: "https://" + name + ".invalid",
        hiringFor: "Demo project teams",
        ownerUserId: seedId(recruiters[i]),
      },
    });
  }
  for (const [i, name] of recruiters.entries()) {
    await tx.recruiter.create({
      data: {
        userId: seedId(name),
        organizationId: orgIds[i % orgIds.length],
        approvalStatus: i < 5 ? "approved" : "pending",
        submittedAt: verified,
      },
    });
  }
  for (const [i, name] of actors.entries()) {
    const actor = identity(name, i < students.length ? "student" : "recruiter");
    await asActor(tx, actor, async () => {
      await auth.acceptPolicies(tx, actor, auth.policyVersions());
      await notifications.setPreferences(tx, actor, false);
      if (actor.role !== "student") return;
      const skills = ["TypeScript", "SQL", "Go"];
      await profiles.saveProfile(tx, actor, {
        handle: name,
        headline: "Demo builder " + (i + 1),
        bio: "Fictional work for testing Scoutly.",
        department: [
          "Computer Science",
          "Electrical Engineering",
          "Mechanical Engineering",
        ][i % 3],
        graduationYear: 2027 + (i % 4),
        visibility: i >= 27 ? "hidden" : i >= 23 ? "recruiters_only" : "public",
        skills: i < 20 ? [skills[i % 3], "TypeScript"] : [],
      });
      const project = {
        title: "Demo tool " + (i + 1),
        description: "A fictional project with a reproducible example.",
        techStack: [],
        repoUrl: "https://" + name + ".invalid/demo",
        demoUrl: null,
        status: i >= 20 ? "draft" : "published",
        skills: i < 12 ? ["TypeScript", skills[i % 3]] : ["SQL"],
      };
      await profiles.saveProject(tx, actor, project);
      if (i < 3) {
        await profiles.createGitHubDraft(
          tx,
          actor,
          {
            id: i + 1,
            name: "Demo GitHub draft",
            description: "Synthetic import example.",
            html_url: "https://github.invalid/" + name + "/demo",
            language: "TypeScript",
            topics: [],
            stargazers_count: 0,
            pushed_at: null,
            fork: false,
            archived: false,
            private: false,
            owner: { id: i + 1, login: name },
          },
          ["TypeScript"],
        );
      }
    });
  }

  for (let i = 0; i < 8; i++) {
    const reviewer = identity(recruiters[i % 5], "recruiter");
    const opening = await asActor(tx, reviewer, async () => {
      const created = await openingsService.save(
        tx,
        reviewer.userId,
        openingInput.parse({
          title: "seed-opening-" + (i + 1),
          type: "project",
          first30Days: "Deliver a small documented prototype.",
          description: "Fictional requirement brief.",
          remote: true,
          payIsZero: i === 0,
          ...(i
            ? {
                payMin: 5000,
                payMax: 9000,
                payCurrency: "INR",
                payPeriod: "fixed",
              }
            : {}),
          responseDeadlineDays: 7,
          blindFirst: i === 1,
          requirements: [
            {
              skill: "TypeScript",
              kind: "must",
              proofExpected: "Show an explicitly linked typed project.",
            },
            {
              skill: "SQL",
              kind: "nice",
              proofExpected: "Show a data model or migration.",
            },
          ],
        }),
      );
      await workflow.transitionOpening(tx, reviewer, created.id, "publish");
      if (i >= 6)
        await workflow.transitionOpening(
          tx,
          reviewer,
          created.id,
          i === 6 ? "pause" : "close",
        );
      return created;
    });
    if (i >= 5) continue;
    const applicant = identity(students[i], "student");
    const application = await asActor(tx, applicant, async () => {
      const options = await applications.options(
        tx,
        applicant.userId,
        opening.id,
      );
      const proof = options.requirements.find((r) => r.kind === "must");
      return workflow.submit(tx, applicant, opening.id, {
        consent: true,
        consentVersion: options.consent.version,
        contactConsent: true,
        proofs: [
          {
            requirementId: proof.requirementId,
            projectId: proof.evidence[0].projectId,
          },
        ],
      });
    });
    if (i === 0) continue;
    await asActor(tx, reviewer, () =>
      workflow.review(
        tx,
        reviewer,
        opening.id,
        application.id,
        i === 1
          ? { action: "shortlist" }
          : i === 4
            ? { action: "decline", reason: "not_a_fit" }
            : { action: "invite" },
      ),
    );
    if (i === 3) {
      const request = await tx.contactRequest.findFirstOrThrow({
        where: { applicationId: application.id, collegeId: college.id },
      });
      await asActor(tx, applicant, () =>
        workflow.decide(tx, applicant, request.id, {
          action: "accept",
          consent: true,
        }),
      );
    }
  }
}

async function resetDemo(tx) {
  const unmarkedOpenings = await tx.opening.count({
    where: {
      organizationId: seedOrg,
      NOT: { title: { startsWith: "seed-opening-" } },
    },
  });
  const externalRecruiters = await tx.recruiter.count({
    where: { organizationId: seedOrg, userId: { notIn: accounts } },
  });
  const externalApplications = await tx.application.count({
    where: {
      OR: [
        {
          opening: { organizationId: seedOrg },
          studentProfile: { userId: { notIn: accounts } },
        },
        {
          opening: { organizationId: { notIn: orgIds } },
          studentProfile: { userId: seedAccount },
        },
      ],
    },
  });
  const externalContacts = await tx.contactRequest.count({
    where: {
      OR: [
        { organizationId: seedOrg, studentUserId: { notIn: accounts } },
        { studentUserId: seedAccount, recruiterUserId: { notIn: accounts } },
      ],
    },
  });
  if (
    unmarkedOpenings ||
    externalRecruiters ||
    externalApplications ||
    externalContacts
  )
    throw new Error(
      "Demo data has non-demo records or relationships. Reset was refused.",
    );
  const uploads =
    await tx.$queryRaw`SELECT upload_id AS id FROM public.account_upload_assets WHERE user_id = ANY(${accounts}::uuid[])`;
  for (const { id } of uploads) await app.get(ProjectStorage).purgeUpload(id);
  await tx.auditLog.deleteMany({ where: { actorUserId: seedAccount } });
  await tx.application.deleteMany({
    where: {
      opening: { organizationId: seedOrg },
      studentProfile: { userId: seedAccount },
    },
  });
  await tx.contactRequest.deleteMany({ where: { studentUserId: seedAccount } });
  await tx.opening.deleteMany({ where: { organizationId: seedOrg } });
  await tx.user.deleteMany({ where: { id: seedAccount } });
  await tx.organization.deleteMany({ where: { id: seedOrg } });
}

const reset = process.argv.includes("--reset");
try {
  await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('scoutly-demo-v1'))`;
      const existing = await tx.user.findMany({
        where: { OR: [{ id: seedAccount }, { email: { in: emails } }] },
      });
      if (
        existing.some(
          ({ id, email }) => accounts[emails.indexOf(email)] !== id,
        ) ||
        (existing.length && existing.length !== accounts.length)
      )
        throw new Error(
          "Demo account markers do not match. Refusing to change the database.",
        );
      const orgs = await tx.organization.findMany({ where: { id: seedOrg } });
      if (
        orgs.some(
          ({ id, name }) => organizations[orgIds.indexOf(id)] !== name,
        ) ||
        orgs.length !== (existing.length ? orgIds.length : 0)
      )
        throw new Error("Demo organization markers do not match.");
      if (reset && existing.length) await resetDemo(tx);
      if (!reset && !existing.length) await writeDemo(tx);
    },
    { timeout: 120000 },
  );
  if (!reset) {
    const matching = app.get(MatchingService);
    await matching.activateVersion();
    const profiles = await prisma.studentProfile.findMany({
      where: { userId: seedAccount },
      select: { id: true },
    });
    const openings = await prisma.opening.findMany({
      where: { organizationId: seedOrg, status: "published" },
      select: { id: true },
    });
    for (const opening of openings)
      for (const profile of profiles)
        await matching.recompute({
          openingId: opening.id,
          profileId: profile.id,
        });
  }
  process.stdout.write(JSON.stringify(await counts(prisma)) + "\n");
} finally {
  await prisma.$disconnect();
  await app.close();
}
