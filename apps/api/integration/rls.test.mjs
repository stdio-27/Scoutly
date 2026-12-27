import { registerAuthTests } from "./auth-cases.mjs";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { DatabaseService } from "../dist/database/database.service.js";
import { PrismaClient } from "../dist/generated/prisma/client.js";
import { PrismaPg } from "@prisma/adapter-pg";

const envFile = new URL("../../../.env", import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const adminUrl = new URL(
  process.env.DATABASE_ADMIN_URL ??
    "postgresql://scoutly:scoutly-dev@127.0.0.1:15432/scoutly",
);
const runtimeUrl = new URL(
  process.env.DATABASE_URL ??
    "postgresql://scoutly_app:scoutly-app-dev@127.0.0.1:15432/scoutly",
);
const databaseName = "scoutly_rls_" + randomBytes(10).toString("hex");
const admin = new pg.Pool({ connectionString: adminUrl.href });

let created = false;
let database;
let seed;

function forTestDatabase(connection) {
  const url = new URL(connection);
  url.pathname = "/" + databaseName;
  return url.href;
}

function identity(user) {
  return { userId: user.id, role: user.role, collegeId: user.collegeId };
}

async function createFixtures(db) {
  const a = await db.college.create({
    data: { name: "College A", slug: "a", emailDomains: ["a.example"] },
  });
  const b = await db.college.create({
    data: { name: "College B", slug: "b", emailDomains: ["b.example"] },
  });
  const organization = await db.organization.create({
    data: { name: "Example Org" },
  });

  const createUser = (name, role, collegeId = null) =>
    db.user.create({
      data: { email: name + "@example.test", role, collegeId },
    });

  const studentA = await createUser("student-a", "student", a.id);
  const classmate = await createUser("classmate", "student", a.id);
  const studentB = await createUser("student-b", "student", b.id);
  const collegeAdmin = await createUser("admin-a", "college_admin", a.id);
  const platform = await createUser("platform", "platform_admin");
  const approved = await createUser("approved", "recruiter");
  const pending = await createUser("pending", "recruiter");
  await db.recruiter.createMany({
    data: [
      {
        userId: approved.id,
        organizationId: organization.id,
        approvalStatus: "approved",
      },
      {
        userId: pending.id,
        organizationId: organization.id,
        approvalStatus: "pending",
      },
    ],
  });

  const skill = await db.skill.upsert({
    where: { slug: "typescript" },
    create: { name: "TypeScript", slug: "typescript" },
    update: {},
  });

  async function createProfile(user, handle, visibility) {
    const keys = { collegeId: user.collegeId };
    const profile = await db.studentProfile.create({
      data: { ...keys, userId: user.id, handle, visibility },
    });
    const project = await db.project.create({
      data: {
        ...keys,
        profileId: profile.id,
        title: handle,
        status: "published",
      },
    });
    await db.profileSkill.create({
      data: { ...keys, profileId: profile.id, skillId: skill.id },
    });
    await db.projectSkill.create({
      data: { ...keys, projectId: project.id, skillId: skill.id },
    });
    await db.importConnection.create({
      data: {
        ...keys,
        userId: user.id,
        provider: "github",
        externalAccountId: handle,
      },
    });
    await db.consentRecord.create({
      data: { ...keys, userId: user.id, document: "terms", version: "1" },
    });
    await db.auditLog.create({
      data: {
        ...keys,
        actorUserId: user.id,
        action: "create",
        resourceType: "profile",
        resourceId: profile.id,
      },
    });
    return { profile, project };
  }

  const visibleA = await createProfile(studentA, "visible-a", "public");
  const hidden = await createProfile(classmate, "hidden", "hidden");
  const visibleB = await createProfile(
    studentB,
    "visible-b",
    "recruiters_only",
  );
  const draft = await db.project.create({
    data: { collegeId: a.id, profileId: visibleA.profile.id, title: "Draft" },
  });
  await db.projectSkill.create({
    data: { collegeId: a.id, projectId: draft.id, skillId: skill.id },
  });

  return {
    a,
    b,
    studentA,
    classmate,
    studentB,
    approved,
    pending,
    collegeAdmin,
    platform,
    visibleA,
    visibleB,
    hidden,
    draft,
    skill,
  };
}

beforeAll(async () => {
  if (
    adminUrl.hostname !== runtimeUrl.hostname ||
    adminUrl.port !== runtimeUrl.port ||
    runtimeUrl.username !== "scoutly_app"
  )
    throw new Error(
      "Supply admin and restricted app URLs for the same test database server",
    );

  await admin.query(`CREATE DATABASE "${databaseName}" TEMPLATE template0`);
  created = true;
  const fixtureUrl = forTestDatabase(adminUrl);
  execFileSync(
    process.execPath,
    [
      createRequire(import.meta.url).resolve("prisma/build/index.js"),
      "migrate",
      "deploy",
    ],
    {
      cwd: new URL("../", import.meta.url),
      env: { ...process.env, DATABASE_ADMIN_URL: fixtureUrl },
      stdio: "pipe",
    },
  );

  const fixtures = new PrismaClient({
    adapter: new PrismaPg({ connectionString: fixtureUrl }),
  });
  try {
    seed = await createFixtures(fixtures);
  } finally {
    await fixtures.$disconnect();
  }

  database = new DatabaseService(forTestDatabase(runtimeUrl));
});

afterAll(async () => {
  try {
    await database?.onModuleDestroy();
    if (created) await admin.query(`DROP DATABASE "${databaseName}"`);
  } finally {
    await admin.end();
  }
});

test("a student can read and edit their own profile and cannot access a peer or another tenant", async () => {
  await database.withRequestTransaction(identity(seed.studentA), async (tx) => {
    expect((await tx.college.findMany()).map(({ id }) => id)).toEqual([
      seed.a.id,
    ]);
    expect((await tx.user.findMany()).map(({ id }) => id)).toEqual([
      seed.studentA.id,
    ]);
    expect((await tx.studentProfile.findMany()).map(({ id }) => id)).toEqual([
      seed.visibleA.profile.id,
    ]);
    expect(
      await tx.project.findUnique({ where: { id: seed.visibleB.project.id } }),
    ).toBeNull();
    expect(
      await tx.profileSkill.count({ where: { collegeId: seed.b.id } }),
    ).toBe(0);
    expect(
      await tx.projectSkill.count({ where: { collegeId: seed.b.id } }),
    ).toBe(0);
    expect(await tx.importConnection.count()).toBe(1);
    expect(await tx.consentRecord.count()).toBe(1);
    expect(await tx.auditLog.count()).toBe(0);
    expect(
      await tx.studentProfile.updateMany({
        where: {
          id: { in: [seed.visibleB.profile.id, seed.hidden.profile.id] },
        },
        data: { headline: "Unexpected update" },
      }),
    ).toEqual({ count: 0 });

    expect(
      await tx.studentProfile.update({
        where: { id: seed.visibleA.profile.id },
        data: { headline: "New headline" },
      }),
    ).toMatchObject({ headline: "New headline" });
  });

  await expect(
    database.withRequestTransaction(identity(seed.studentA), (tx) =>
      tx.project.create({
        data: {
          profileId: seed.visibleB.profile.id,
          collegeId: seed.b.id,
          title: "Denied",
        },
      }),
    ),
  ).rejects.toThrow();

  await expect(
    database.withRequestTransaction(identity(seed.studentA), (tx) =>
      tx.studentProfile.update({
        where: { id: seed.visibleA.profile.id },
        data: { collegeId: seed.b.id, userId: seed.studentB.id },
      }),
    ),
  ).rejects.toThrow();
});

test("college admins read their own college and platform admins read across colleges", async () => {
  await database.withRequestTransaction(
    identity(seed.collegeAdmin),
    async (tx) => {
      expect(
        (await tx.studentProfile.findMany()).map(({ handle }) => handle).sort(),
      ).toEqual(["hidden", "visible-a"]);
      expect(await tx.project.count()).toBe(3);
      expect(await tx.auditLog.count()).toBe(2);
      expect(await tx.college.count()).toBe(1);
    },
  );
  await database.withRequestTransaction(identity(seed.platform), async (tx) => {
    expect(await tx.college.count()).toBe(3);
    expect(await tx.studentProfile.count()).toBe(3);
    expect(await tx.project.count()).toBe(4);
    expect(await tx.auditLog.count()).toBe(3);
  });
});

test("approved recruiters see visible profiles and published projects, while pending recruiters see neither", async () => {
  await database.withRequestTransaction(identity(seed.approved), async (tx) => {
    expect(
      (await tx.studentProfile.findMany()).map(({ handle }) => handle).sort(),
    ).toEqual(["visible-a", "visible-b"]);
    expect(
      (await tx.project.findMany()).map(({ title }) => title).sort(),
    ).toEqual(["visible-a", "visible-b"]);
    expect(await tx.profileSkill.count()).toBe(2);
    expect(await tx.projectSkill.count()).toBe(2);
    expect(
      await tx.studentProfile.findUnique({
        where: { id: seed.hidden.profile.id },
      }),
    ).toBeNull();
    expect(
      await tx.user.findUnique({ where: { id: seed.studentA.id } }),
    ).toBeNull();
    expect(
      await tx.project.findUnique({ where: { id: seed.draft.id } }),
    ).toBeNull();
  });
  await database.withRequestTransaction(identity(seed.pending), async (tx) => {
    expect(await tx.studentProfile.count()).toBe(0);
    expect(await tx.project.count()).toBe(0);
    expect(await tx.projectSkill.count()).toBe(0);
  });
});

test("every table returns zero rows without context, including after an authenticated transaction", async () => {
  await database.withRequestTransaction(identity(seed.studentA), async (tx) => {
    const [context] = await tx.$queryRaw`
      SELECT current_setting('app.user_id') AS "userId",
             current_setting('app.role') AS role,
             current_setting('app.college_id') AS "collegeId"
    `;
    expect(context).toEqual(identity(seed.studentA));
  });

  await database.withRequestTransaction(null, async (tx) => {
    const [{ counts }] = await tx.$queryRaw`
      SELECT ARRAY[
        (SELECT count(*)::int FROM public.colleges),
        (SELECT count(*)::int FROM public.users),
        (SELECT count(*)::int FROM public.organizations),
        (SELECT count(*)::int FROM public.recruiters),
        (SELECT count(*)::int FROM public.student_profiles),
        (SELECT count(*)::int FROM public.skills),
        (SELECT count(*)::int FROM public.profile_skills),
        (SELECT count(*)::int FROM public.projects),
        (SELECT count(*)::int FROM public.project_skills),
        (SELECT count(*)::int FROM public.import_connections),
        (SELECT count(*)::int FROM public.audit_logs),
        (SELECT count(*)::int FROM public.consent_records)
      ] AS counts
    `;
    expect(counts).toEqual(Array(12).fill(0));
  });

  const freshConnection = new pg.Client({
    connectionString: forTestDatabase(runtimeUrl),
  });
  await freshConnection.connect();
  try {
    const { rows } = await freshConnection.query(
      "SELECT count(*)::int AS total FROM public.student_profiles",
    );
    expect(rows[0].total).toBe(0);
    await expect(
      freshConnection.query("TRUNCATE public.audit_logs"),
    ).rejects.toMatchObject({ code: "42501" });
  } finally {
    await freshConnection.end();
  }
});

test("the transaction helper rejects an administrator database connection before executing work", async () => {
  const invalid = new DatabaseService(forTestDatabase(adminUrl));
  try {
    await expect(
      invalid.withRequestTransaction(identity(seed.platform), () => {
        throw new Error("Callback must never run");
      }),
    ).rejects.toThrow("restricted scoutly_app login");
  } finally {
    await invalid.onModuleDestroy();
  }
});

test("the demo seed is idempotent, enforces visibility, and resets only its own rows", async () => {
  const adminConnection = forTestDatabase(adminUrl);
  const db = new pg.Client({ connectionString: adminConnection });
  const run = (...args) =>
    JSON.parse(
      execFileSync(process.execPath, ["scripts/seed.mjs", ...args], {
        encoding: "utf8",
        timeout: 120000,
        env: {
          ...process.env,
          NODE_ENV: "test",
          SEED_ALLOW: "1",
          SEED_DATABASE_URL: adminConnection,
          DATABASE_URL: forTestDatabase(runtimeUrl),
        },
      }).trim(),
    );
  const snapshot = async () =>
    (
      await db.query(`
    SELECT (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.student_profiles p WHERE p.handle LIKE 'seed-%') AS profiles,
      (SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM public.openings o WHERE o.title LIKE 'seed-opening-%') AS openings,
      (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.applications a JOIN public.student_profiles p ON p.id=a.student_profile_id WHERE p.handle LIKE 'seed-%') AS applications,
      (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.match_results m JOIN public.student_profiles p ON p.id=m.student_profile_id WHERE p.handle LIKE 'seed-%') AS matches
  `)
    ).rows[0];
  await db.connect();
  try {
    const first = run();
    expect(first).toMatchObject({
      students: 30,
      approvedRecruiters: 5,
      pendingRecruiters: 1,
      organizations: 3,
      projects: 33,
      openings: 8,
      applications: 5,
      contacts: 2,
      matches: 180,
    });
    const original = await snapshot();
    expect(original.applications.map(({ state }) => state).sort()).toEqual([
      "connected",
      "declined",
      "invited",
      "shortlisted",
      "submitted",
    ]);
    expect(run()).toEqual(first);
    expect(await snapshot()).toEqual(original);
    const {
      rows: [recruiter],
    } = await db.query(
      "SELECT id FROM public.users WHERE email='seed-recruiter-1@seed.invalid'",
    );
    await database.withRequestTransaction(
      { userId: recruiter.id, role: "recruiter", collegeId: null },
      async (tx) => {
        const visible = await tx.studentProfile.findMany({
          where: { handle: { startsWith: "seed-" } },
          select: { visibility: true },
        });
        expect(visible).toHaveLength(27);
        expect(visible.every(({ visibility }) => visibility !== "hidden")).toBe(
          true,
        );
      },
    );
    const [{ id: openingId, title }] = original.openings;
    await db.query("UPDATE public.openings SET title=$1 WHERE id=$2", [
      "Unmarked opening",
      openingId,
    ]);
    expect(() => run("--reset")).toThrow(/non-demo records or relationships/);
    const preserved = await db.query(
      "SELECT title FROM public.openings WHERE id=$1",
      [openingId],
    );
    expect(preserved.rows).toEqual([{ title: "Unmarked opening" }]);
    await db.query("UPDATE public.openings SET title=$1 WHERE id=$2", [
      title,
      openingId,
    ]);
    expect(Object.values(run("--reset"))).toEqual(Array(9).fill(0));
    expect(await snapshot()).toEqual({
      profiles: null,
      openings: null,
      applications: null,
      matches: null,
    });
    expect(
      (
        await db.query("SELECT id FROM public.users WHERE id=$1", [
          seed.studentA.id,
        ])
      ).rowCount,
    ).toBe(1);
  } finally {
    await db.end();
  }
}, 240000);

registerAuthTests(() => ({
  adminUrl: forTestDatabase(adminUrl),
  runtimeUrl: forTestDatabase(runtimeUrl),
}));
