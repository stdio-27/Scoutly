import { Queue, QueueEvents, Worker } from "bullmq";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { expect, test } from "vitest";
import { registerContactTests } from "./contact-cases.mjs";
import { registerPrivacyTests } from "./privacy-cases.mjs";
import { registerSafetyTests } from "./safety-cases.mjs";
import { registerAuthorizationMatrix } from "./authorization-matrix.mjs";
import { registerPaginationCases } from "./pagination-cases.mjs";

const require = createRequire(import.meta.url);
const {
  ApplicationJobsService,
} = require("../dist/modules/applications/application-jobs.service.js");
const { DatabaseService } = require("../dist/database/database.service.js");
const { decodeCursor, encodeCursor } = require("../dist/http-pagination.js");
const {
  MatchingService,
} = require("../dist/modules/matching/matching.service.js");
const {
  consent,
} = require("../dist/modules/applications/application-contract.js");

export function registerApplicationTests({
  getDb,
  getRedis,
  getApp,
  get,
  write,
  login,
  http,
}) {
  async function fixture() {
    const db = getDb();
    const tag = randomBytes(6).toString("hex");
    const alternateDomain = "application-" + tag + ".example";
    await db.query(
      "INSERT INTO public.colleges (name,slug,email_domains) VALUES ($1,$2,$3)",
      ["Proof College", "proof-" + tag, [alternateDomain]],
    );
    const owner = await login("example.test", "recruiter");
    const other = await login("example.test", "recruiter");
    const pending = await login("example.test", "recruiter");
    const student = await login("nits.ac.in");
    const peer = await login(alternateDomain);
    await db.query(
      "UPDATE public.recruiters SET approval_status='approved' WHERE user_id IN ($1,$2)",
      [owner.id, other.id],
    );

    for (const [person, label] of [
      [student, "private"],
      [peer, "peer"],
    ]) {
      person.handle = label + "-" + tag;
      const saved = await write(
        "/me/profile",
        person,
        {
          handle: person.handle,
          headline: "",
          bio: "",
          department: "Computing",
          graduationYear: 2097,
          visibility: "hidden",
          skills: ["Go"],
        },
        "PUT",
      );
      expect(saved.status).toBe(200);
    }
    const initialProject = {
      title: "Original typed service",
      description: "Original summary",
      techStack: [],
      repoUrl: "https://example.test/proof",
      demoUrl: null,
      skills: ["TS"],
      status: "published",
    };
    async function project(person, input = initialProject) {
      const res = await write("/me/projects", person, input);
      expect(res.status).toBe(200);
      return res.json();
    }
    const createdOpenings = [];
    async function opening(blindFirst = true) {
      const input = {
        title: "Proof " + tag + " " + (createdOpenings.length + 1),
        type: "internship",
        payIsZero: true,
        responseDeadlineDays: 7,
        eligibleDepartments: ["Computing"],
        eligibleGraduationYears: [2097],
        blindFirst,
        requirements: [
          {
            skill: "TypeScript",
            kind: "must",
            proofExpected: "A typed service",
          },
          { skill: "Go", kind: "must", proofExpected: "A Go tool" },
          { skill: "Ruby", kind: "nice", proofExpected: "A Ruby script" },
        ],
      };
      const created = await write("/recruiter/openings", owner, input);
      expect(created.status).toBe(201);
      const opening = await created.json();
      opening.input = input;
      const path = "/recruiter/openings/" + opening.id;
      expect((await write(path + "/publish", owner)).status).toBe(200);
      const options = await (
        await get("/openings/" + opening.id + "/application-options", student)
      ).json();
      opening.bySkill = Object.fromEntries(
        options.requirements.map((requirement) => [
          requirement.skill,
          requirement,
        ]),
      );
      createdOpenings.push(opening);
      return opening;
    }
    return {
      db,
      tag,
      owner,
      other,
      pending,
      student,
      peer,
      initialProject,
      project,
      opening,
    };
  }

  const studentPath = (opening) => "/openings/" + opening.id + "/applications";
  const recruiterPath = (opening) => "/recruiter/openings/" + opening.id;
  const roster = (opening) => recruiterPath(opening) + "/applications";
  const review = (opening, id) => roster(opening) + "/" + id + "/review";
  const proof = (opening, project, skill = "TypeScript") => ({
    projectId: project.id,
    requirementId: opening.bySkill[skill].requirementId,
  });
  const form = (proofs, extra = {}) => ({
    consent: true,
    consentVersion: consent.version,
    proofs,
    ...extra,
  });

  registerAuthorizationMatrix({ fixture, login, http, getApp });
  registerPaginationCases({
    fixture,
    login,
    get,
    write,
    proof,
    form,
    studentPath,
    roster,
  });
  registerSafetyTests({
    fixture,
    login,
    getApp,
    get,
    write,
    review,
    roster,
    proof,
    form,
    studentPath,
  });
  registerPrivacyTests({
    fixture,
    getApp,
    get,
    write,
    proof,
    form,
    review,
    studentPath,
    roster,
  });

  registerContactTests({
    fixture,
    getApp,
    getRedis,
    get,
    write,
    proof,
    form,
    review,
    recruiterPath,
    studentPath,
  });

  test("student match pages globally rank current-version scores and stay stable through score updates", async () => {
    const { db, student, peer, opening } = await fixture();
    const classmate = await login("nits.ac.in");
    const matching = getApp().get(MatchingService);
    const openings = [
      await opening(false),
      await opening(false),
      await opening(false),
      await opening(false),
    ];
    for (const [index, brief] of openings.entries()) {
      await db.query(
        `
        INSERT INTO public.match_results (opening_id, student_profile_id, college_id, score, must_coverage, breakdown, score_version, opening_revision, profile_revision)
        SELECT o.id, p.id, p.college_id, $3, 10000, '[]', $4, o.match_revision, p.match_revision
        FROM public.openings o CROSS JOIN public.student_profiles p WHERE o.id=$1 AND p.user_id=$2
      `,
        [
          brief.id,
          student.id,
          [9000, 3000, 7000, 10000][index],
          index === 3 ? "old-version" : matching.version,
        ],
      );
    }
    const url = "/matches/openings?limit=2&includeOpening=true";
    const first = await get(url, student);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual([
      expect.objectContaining({
        openingId: openings[0].id,
        score: 90,
        opening: expect.objectContaining({ id: openings[0].id }),
      }),
      expect.objectContaining({ openingId: openings[2].id, score: 70 }),
    ]);
    const cursor = first.headers.get("x-next-cursor");
    expect(cursor).toBeTruthy();
    await db.query(
      "UPDATE public.match_results SET score=9900 WHERE opening_id=$1",
      [openings[1].id],
    );
    const second = await get(url + "&cursor=" + cursor, student);
    expect(second.status).toBe(200);
    const [remaining] = await second.json();
    expect(remaining).toMatchObject({ openingId: openings[1].id, score: 30 });
    const fresh = await get(url, student);
    expect((await fresh.json())[0]).toMatchObject({
      openingId: openings[1].id,
      score: 99,
    });
    await db.query(
      "UPDATE public.match_results SET score=9900 WHERE opening_id=$1",
      [openings[0].id],
    );
    const tieUrl = "/matches/openings?limit=1";
    const tieFirst = await get(tieUrl, student);
    const tieSecond = await get(
      tieUrl + "&cursor=" + tieFirst.headers.get("x-next-cursor"),
      student,
    );
    expect([
      (await tieFirst.json())[0].openingId,
      (await tieSecond.json())[0].openingId,
    ]).toEqual([openings[0].id, openings[1].id].sort());
    const scope = "student-match-list:" + student.id;
    const position = decodeCursor(scope, cursor);
    const changed = await get(
      url +
        "&cursor=" +
        encodeCursor(scope, { ...position, version: "old-version" }),
      student,
    );
    expect(changed.status).toBe(400);
    expect((await changed.json()).message).toContain("Reload the first page");
    const database = getApp().get(DatabaseService);
    for (const actor of [student, classmate, peer]) {
      const rows = await database.withRequestTransaction(
        { role: "student", userId: actor.id, collegeId: actor.college_id },
        (tx) =>
          tx.$queryRaw`SELECT opening_id FROM public.student_match_pages WHERE snapshot_id=${position.snapshot}::uuid`,
      );
      if (actor.id === student.id) {
        expect(rows.map(({ opening_id }) => opening_id)).toEqual(
          expect.arrayContaining(openings.map(({ id }) => id)),
        );
      } else expect(rows).toEqual([]);
    }
    const {
      rows: [security],
    } = await db.query(`
      SELECT relrowsecurity, relforcerowsecurity, has_table_privilege('scoutly_app', oid, 'UPDATE') AS can_update
      FROM pg_class WHERE oid='public.student_match_pages'::regclass
    `);
    expect(security).toEqual({
      relrowsecurity: true,
      relforcerowsecurity: true,
      can_update: false,
    });
    await db.query(
      "UPDATE public.student_match_pages SET expires_at=now() - interval '1 second' WHERE snapshot_id=$1",
      [position.snapshot],
    );
    const expired = await get(url + "&cursor=" + cursor, student);
    expect(expired.status).toBe(400);
    expect((await expired.json()).message).toContain("Reload the first page");
    await matching.sweep(matching.version);
    expect(
      (
        await db.query(
          "SELECT 1 FROM public.student_match_pages WHERE snapshot_id=$1",
          [position.snapshot],
        )
      ).rowCount,
    ).toBe(0);
  }, 30000);

  test("recruiter evidence SQL requires active ownership and withholds private contact text", async () => {
    const ctx = await fixture();
    const { db, student, owner, peer } = ctx;
    const phone = "+91 98765 43210";
    const linkedIn = "https://www.linkedin.com/in/fixture-person";
    const project = await ctx.project(student, {
      ...ctx.initialProject,
      description: "Contact " + phone,
      repoUrl: linkedIn,
    });
    const opening = await ctx.opening(false);
    const response = await write(
      studentPath(opening),
      student,
      form([proof(opening, project)], { note: student.email + " " + linkedIn }),
    );
    expect(response.status).toBe(201);
    const { id } = await response.json();
    const runtime = getApp().get(DatabaseService);
    const identity = { userId: owner.id, role: "recruiter", collegeId: null };
    const read = (actor = identity) =>
      runtime.withRequestTransaction(
        actor,
        (tx) =>
          tx.$queryRaw`SELECT * FROM scoutly_context.recruiter_application_evidence(${id}::uuid)`,
      );
    const [visible] = await read();
    expect(visible).toMatchObject({
      masked: false,
      note: "[contact hidden] [contact hidden]",
      proofs: [{ project: { summary: "Contact [contact hidden]", links: [] } }],
    });
    for (const value of [phone, student.email, linkedIn])
      expect(JSON.stringify(visible)).not.toContain(value);
    await runtime.withRequestTransaction(identity, async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.college_id', ${peer.college_id}, true)`;
      expect(
        await tx.$queryRaw`SELECT * FROM scoutly_context.recruiter_application_evidence(${id}::uuid)`,
      ).toEqual([]);
    });
    await db.query(
      "UPDATE public.recruiters SET approval_status='pending' WHERE user_id=$1",
      [owner.id],
    );
    expect(await read()).toEqual([]);
    await db.query(
      "UPDATE public.recruiters SET approval_status='approved' WHERE user_id=$1",
      [owner.id],
    );
    await db.query("UPDATE public.users SET status='suspended' WHERE id=$1", [
      owner.id,
    ]);
    expect(await read()).toEqual([]);
    await db.query("UPDATE public.users SET status='active' WHERE id=$1", [
      owner.id,
    ]);
    await db.query(
      "INSERT INTO public.recruiter_blocks (student_user_id,college_id,recruiter_user_id) VALUES ($1,$2,$3)",
      [student.id, student.college_id, owner.id],
    );
    expect(await read()).toEqual([]);
    const {
      rows: [permissions],
    } = await db.query(`
      SELECT p.prosecdef, p.proconfig,
        has_function_privilege('scoutly_app', p.oid, 'EXECUTE') AS app_execute,
        EXISTS (SELECT FROM aclexplode(p.proacl) WHERE grantee=0) AS public_execute,
        has_column_privilege('scoutly_contact_projection', 'public.application_details', 'match_breakdown', 'SELECT') AS breakdown_access
      FROM pg_proc p WHERE p.oid='scoutly_context.recruiter_application_evidence(uuid)'::regprocedure
    `);
    expect(permissions).toEqual({
      prosecdef: true,
      proconfig: ["search_path=pg_catalog"],
      app_execute: true,
      public_execute: false,
      breakdown_access: false,
    });
  });

  test("applications preserve scoped evidence, mask blind review, and enforce consent, ownership, uniqueness and the concurrent cap", async () => {
    const {
      db,
      owner,
      other,
      pending,
      student,
      peer,
      project,
      opening,
      initialProject,
    } = await fixture();
    const original = await project(student);
    const backup = await project(student, {
      ...initialProject,
      title: "Backup typed service",
    });
    const nice = await project(student, {
      ...initialProject,
      title: "Ruby script",
      skills: ["Ruby"],
    });
    const draft = await project(student, {
      ...initialProject,
      title: "Unpublished project",
      status: "draft",
    });
    const foreign = await project(peer);
    const primary = await opening();
    const payload = form([proof(primary, original)], {
      note: "Literal <b>note</b> " + student.email,
    });
    for (const invalid of [
      { ...payload, consent: false },
      { ...payload, note: "x".repeat(301) },
      form([proof(primary, nice, "Ruby")]),
      form([proof(primary, draft)]),
      form([proof(primary, foreign)]),
      form([proof(primary, original), proof(primary, original)]),
    ])
      expect((await write(studentPath(primary), student, invalid)).status).toBe(
        400,
      );

    const repeated = await Promise.all([
      write(studentPath(primary), student, payload),
      write(studentPath({ id: primary.id.toUpperCase() }), student, payload),
    ]);
    expect(repeated.map(({ status }) => status).sort()).toEqual([201, 409]);
    const first = await repeated.find(({ status }) => status === 201).json();
    expect(first.state).toBe("submitted");
    const before = await (await get(roster(primary), owner)).json();
    expect(before.applications).toEqual([
      expect.objectContaining({
        id: first.id,
        masked: true,
        note: null,
        handle: null,
        college: null,
        proofs: [],
        attachedCoverage: 50,
        scoreVersion: expect.stringMatching(/^[0-9a-f]{64}$/),
        requirements: expect.arrayContaining([
          expect.objectContaining({ skill: "TypeScript", attachedCount: 1 }),
        ]),
      }),
    ]);
    for (const hidden of [
      "Literal",
      student.handle,
      original.title,
      original.repoUrl,
      student.email,
    ])
      expect(JSON.stringify(before)).not.toContain(hidden);
    expect((await get(roster(primary), other)).status).toBe(404);
    expect((await get(roster(primary), pending)).status).toBe(403);
    expect(
      (await write(review(primary, first.id), owner, { action: "invite" }))
        .status,
    ).toBe(409);
    expect(
      (await write("/me/applications/" + first.id + "/withdraw", peer)).status,
    ).toBe(404);
    expect(await (await get("/me/applications", peer)).json()).toEqual([]);

    const database = getApp().get(DatabaseService);
    const recruiter = { role: "recruiter", userId: owner.id, collegeId: null };
    const studentContext = {
      role: "student",
      userId: student.id,
      collegeId: student.college_id,
    };
    const wrongTenant = { ...studentContext, collegeId: peer.college_id };
    await database.withRequestTransaction(recruiter, async (tx) => {
      const evidence =
        await tx.$queryRaw`SELECT * FROM scoutly_context.recruiter_application_evidence(${first.id}::uuid)`;
      expect(evidence).toEqual([
        { masked: true, handle: null, college: null, note: null, proofs: [] },
      ]);
      expect(
        await tx.applicationDetails.count({
          where: { applicationId: first.id },
        }),
      ).toBe(0);
      expect(
        await tx.applicationProof.count({ where: { applicationId: first.id } }),
      ).toBe(0);
    });
    await database.withRequestTransaction(wrongTenant, async (tx) => {
      expect(await tx.application.count({ where: { id: first.id } })).toBe(0);
      expect(
        await tx.applicationDetails.count({
          where: { applicationId: first.id },
        }),
      ).toBe(0);
    });
    await expect(
      database.withRequestTransaction(studentContext, (tx) =>
        tx.applicationProof.createMany({
          data: {
            applicationId: first.id,
            collegeId: student.college_id,
            ...proof(primary, backup),
            projectSnapshot: { title: "Added later", summary: "", links: [] },
          },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      database.withRequestTransaction(studentContext, (tx) =>
        tx.application.update({
          where: { id: first.id },
          data: { state: "withdrawn", shortlistedAt: new Date() },
        }),
      ),
    ).rejects.toThrow("Only shortlisting");
    const beforeEdit = (
      await (await get("/me/applications", student)).json()
    )[0];
    expect(beforeEdit).toMatchObject({
      consentVersion: consent.version,
      consentText: consent.text,
      note: payload.note,
    });
    expect(beforeEdit.consentAt).toEqual(expect.any(String));
    expect(
      beforeEdit.matchBreakdown
        .find(({ skill }) => skill === "TypeScript")
        .evidence.map(({ projectId }) => projectId),
    ).toEqual([original.id]);

    expect(
      (
        await write(
          "/me/projects/" + original.id,
          student,
          {
            ...initialProject,
            title: "Edited title",
            description: "Edited summary",
            status: "draft",
          },
          "PUT",
        )
      ).status,
    ).toBe(200);
    const maskedEdited = (await (await get(roster(primary), owner)).json())
      .applications[0];
    expect(maskedEdited).toMatchObject({
      evidenceChanged: true,
      proofs: [],
      note: null,
    });
    expect(
      (await write(review(primary, first.id), owner, { action: "shortlist" }))
        .status,
    ).toBe(200);
    const shortlisted = await (await get(roster(primary), owner)).json();
    const after = shortlisted.applications[0];
    expect(after).toMatchObject({
      masked: false,
      note: "Literal <b>note</b> [contact hidden]",
      handle: student.handle,
      state: "shortlisted",
      college: "National Institute of Technology Silchar",
      proofs: [
        {
          changed: true,
          project: {
            title: original.title,
            summary: "",
            links: [],
          },
        },
      ],
    });
    expect(after).not.toHaveProperty("email");
    await database.withRequestTransaction(recruiter, async (tx) => {
      const [evidence] =
        await tx.$queryRaw`SELECT * FROM scoutly_context.recruiter_application_evidence(${first.id}::uuid)`;
      expect(evidence).toEqual({
        masked: false,
        handle: student.handle,
        college: after.college,
        note: "Literal <b>note</b> [contact hidden]",
        proofs: after.proofs,
      });
      expect(JSON.stringify(evidence)).not.toContain(student.email);
      expect(
        await tx.applicationDetails.count({
          where: { applicationId: first.id },
        }),
      ).toBe(0);
      expect(
        await tx.applicationProof.count({ where: { applicationId: first.id } }),
      ).toBe(0);
    });
    await database.withRequestTransaction(
      { ...recruiter, userId: other.id },
      async (tx) => {
        expect(
          await tx.$queryRaw`SELECT * FROM scoutly_context.recruiter_application_evidence(${first.id}::uuid)`,
        ).toEqual([]);
      },
    );
    expect(after).not.toHaveProperty("phone");
    expect(JSON.stringify(after)).not.toContain(student.email);
    expect(
      (await get("/recruiter/students/" + student.handle, owner)).status,
    ).toBe(404);
    expect(shortlisted.responseRate).toEqual({
      onTime: 1,
      measured: 1,
      percent: 100,
    });
    expect(
      (await write("/me/projects/" + original.id, student, undefined, "DELETE"))
        .status,
    ).toBe(204);
    const deleted = (await (await get(roster(primary), owner)).json())
      .applications[0];
    expect(deleted.proofs).toEqual(after.proofs);
    const savedProof = await database.withRequestTransaction(
      studentContext,
      (tx) =>
        tx.applicationProof.findFirstOrThrow({
          where: { applicationId: first.id },
        }),
    );
    expect(savedProof).toMatchObject({
      projectId: original.id,
      projectChanged: true,
      projectSnapshot: {
        title: original.title,
        summary: initialProject.description,
        links: [original.repoUrl],
      },
    });
    const [afterDelete] = await (await get("/me/applications", student)).json();
    expect(afterDelete.matchBreakdown).toEqual(beforeEdit.matchBreakdown);
    expect(afterDelete.scoreVersion).toBe(beforeEdit.scoreVersion);

    expect((await write(recruiterPath(primary) + "/pause", owner)).status).toBe(
      200,
    );
    expect(
      (await write(studentPath(primary), peer, form([proof(primary, foreign)])))
        .status,
    ).toBe(404);
    const changedBrief = {
      ...primary.input,
      requirements: primary.input.requirements.map((item) => ({
        ...item,
        proofExpected: item.proofExpected + " updated",
      })),
    };
    expect(
      (await write(recruiterPath(primary), owner, changedBrief, "PUT")).status,
    ).toBe(200);
    expect(
      (await write(recruiterPath(primary) + "/publish", owner)).status,
    ).toBe(200);
    expect(
      (await (await get(roster(primary), owner)).json()).applications[0]
        .requirements,
    ).toEqual(beforeEdit.requirements);

    const alternatives = [
      await opening(false),
      await opening(false),
      await opening(false),
    ];
    const races = await Promise.all(
      alternatives.map((item) =>
        write(studentPath(item), student, form([proof(item, backup)])),
      ),
    );
    expect(races.map(({ status }) => status).sort()).toEqual([201, 201, 409]);
    const accepted = [];
    let blocked;
    for (const [index, res] of races.entries()) {
      if (res.status === 201)
        accepted.push({ item: alternatives[index], id: (await res.json()).id });
      else blocked = alternatives[index];
    }
    expect(
      (await write("/me/applications/" + accepted[0].id + "/withdraw", student))
        .status,
    ).toBe(200);
    expect(
      (
        await write(
          studentPath(accepted[0].item),
          student,
          form([proof(accepted[0].item, backup)]),
        )
      ).status,
    ).toBe(409);
    const freed = await write(
      studentPath(blocked),
      student,
      form([proof(blocked, backup)]),
    );
    expect(freed.status).toBe(201);
    const freedId = (await freed.json()).id;
    expect(
      (
        await write(review(blocked, freedId), owner, {
          action: "decline",
          reason: "skills_gap",
          note: "More testing needed",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await write(
          studentPath(blocked),
          student,
          form([proof(blocked, backup)]),
        )
      ).status,
    ).toBe(409);
    expect(
      await (
        await get("/openings/" + blocked.id + "/application-options", student)
      ).json(),
    ).toMatchObject({ openCount: 2, openLimit: 3 });

    expect(
      (
        await write(review(accepted[1].item, accepted[1].id), owner, {
          action: "invite",
        })
      ).status,
    ).toBe(200);
    expect(
      await (
        await get("/openings/" + blocked.id + "/application-options", student)
      ).json(),
    ).toMatchObject({ openCount: 2, openLimit: 3 });
    expect(
      (await write(recruiterPath(accepted[1].item) + "/fill", owner)).status,
    ).toBe(200);
    expect((await write(recruiterPath(primary) + "/close", owner)).status).toBe(
      200,
    );
    const afterClose = await (await get(roster(primary), owner)).json();
    expect(afterClose).toMatchObject({
      responseRate: { onTime: 0, measured: 0, percent: null },
      applications: [
        { state: "expired", notice: { reason: "opening_closed" } },
      ],
    });
    expect(
      (await (await get(roster(accepted[1].item), owner)).json())
        .applications[0],
    ).toMatchObject({ state: "expired", notice: { reason: "opening_filled" } });
    const history = await (await get("/me/applications", student)).json();
    expect(history.find(({ id }) => id === freedId)).toMatchObject({
      state: "declined",
      declineReason: "skills_gap",
      declineNote: "More testing needed",
    });
    for (const [id, states] of [
      [first.id, ["submitted", "shortlisted", "expired"]],
      [accepted[0].id, ["submitted", "withdrawn"]],
      [accepted[1].id, ["submitted", "invited", "expired"]],
      [freedId, ["submitted", "declined"]],
    ]) {
      const { rows: audit } = await db.query(
        "SELECT action FROM public.audit_logs WHERE resource_id = $1 ORDER BY created_at, id",
        [id],
      );
      expect(audit.map(({ action }) => action)).toEqual(
        states.map((state) => "application_" + state),
      );
    }
  }, 60000);

  test("two students can share proof privately in a blind-first opening and withdraw", async () => {
    const { owner, other, student, peer, project, opening, initialProject } =
      await fixture();
    const phone = "+91 98765 43210";
    const contact = "https://www.linkedin.com/in/private-fixture";
    const firstProject = await project(student);
    const secondProject = await project(peer, {
      ...initialProject,
      title: "Second submitted project",
    });
    const item = await opening();
    const results = await Promise.all([
      write(
        studentPath(item),
        student,
        form([proof(item, firstProject)], {
          note:
            "<b>Plain text</b> " + student.email + " " + phone + " " + contact,
        }),
      ),
      write(
        studentPath(item),
        peer,
        form([proof(item, secondProject)], { note: "Other private note" }),
      ),
    ]);
    expect(results.map(({ status }) => status)).toEqual([201, 201]);
    const [first, second] = await Promise.all(
      results.map((response) => response.json()),
    );
    const before = await (await get(roster(item), owner)).json();
    expect(before.applications).toHaveLength(2);
    for (const candidate of before.applications) {
      expect(candidate).toMatchObject({
        masked: true,
        handle: null,
        college: null,
        note: null,
        proofs: [],
      });
    }
    expect((await get(roster(item), other)).status).toBe(404);
    expect(
      (await get("/recruiter/students/" + student.handle, owner)).status,
    ).toBe(404);
    expect(
      (await write(review(item, first.id), owner, { action: "shortlist" }))
        .status,
    ).toBe(200);
    const after = await (await get(roster(item), owner)).json();
    expect(after.applications.find(({ id }) => id === first.id)).toMatchObject({
      handle: student.handle,
      college: "National Institute of Technology Silchar",
      note: "<b>Plain text</b> [contact hidden] [contact hidden] [contact hidden]",
      proofs: [
        { project: { title: firstProject.title, summary: "", links: [] } },
      ],
    });
    expect(after.applications.find(({ id }) => id === second.id)).toMatchObject(
      {
        masked: true,
        handle: null,
        college: null,
        note: null,
        proofs: [],
      },
    );
    for (const privateValue of [
      student.email,
      peer.email,
      phone,
      contact,
      firstProject.repoUrl,
      secondProject.title,
    ]) {
      expect(JSON.stringify(after)).not.toContain(privateValue);
    }
    const options = () =>
      get("/openings/" + item.id + "/application-options", student);
    expect(await (await options()).json()).toMatchObject({ openCount: 1 });
    expect(
      (await write("/me/applications/" + first.id + "/withdraw", student))
        .status,
    ).toBe(200);
    expect(await (await options()).json()).toMatchObject({ openCount: 0 });
  }, 60000);

  test("delayed and periodic BullMQ jobs expire due submissions exactly once and preserve responded applications", async () => {
    const { db, tag, owner, student, project, opening } = await fixture();
    const sample = await project(student);
    async function submitNew() {
      const item = await opening(false);
      const res = await write(
        studentPath(item),
        student,
        form([proof(item, sample)]),
      );
      expect(res.status).toBe(201);
      return { item, ...(await res.json()) };
    }
    const delayed = await submitNew();
    const missed = await submitNew();
    const responded = await submitNew();
    const jobs = getApp().get(ApplicationJobsService);
    const connection = { ...getRedis().options, maxRetriesPerRequest: null };
    const queueName = "application-test-" + tag;
    const queue = new Queue(queueName, { connection });
    const events = new QueueEvents(queueName, { connection });
    const worker = new Worker(queueName, ({ data }) => jobs.expire(data), {
      connection,
    });
    await events.waitUntilReady();
    try {
      expect(
        (
          await write(review(responded.item, responded.id), owner, {
            action: "shortlist",
          })
        ).status,
      ).toBe(200);
      await jobs.sweep(queue);
      const job = await queue.getJob("application-deadline-" + delayed.id);
      expect(job.delay).toBeGreaterThan(0);
      await db.query(
        "UPDATE public.applications SET deadline_at = CURRENT_TIMESTAMP - interval '1 minute' WHERE id = ANY($1::uuid[])",
        [[delayed.id, missed.id, responded.id]],
      );
      const wait = job.waitUntilFinished(events, 10000);
      await job.promote();
      expect(await wait).toBe(1);
      expect(await jobs.expire({ applicationId: delayed.id })).toBe(0);
      await jobs.sweep(queue);
      await jobs.sweep(queue);
      const history = await (await get("/me/applications", student)).json();
      for (const id of [delayed.id, missed.id]) {
        expect(history.find((item) => item.id === id)).toMatchObject({
          state: "expired",
          notice: { reason: "deadline" },
        });
        const {
          rows: [audit],
        } = await db.query(
          "SELECT count(*)::int AS count FROM public.audit_logs WHERE resource_id=$1 AND action='application_expired'",
          [id],
        );
        expect(audit.count).toBe(1);
      }
      expect(history.find((item) => item.id === responded.id)).toMatchObject({
        state: "shortlisted",
        notice: null,
      });
      expect(
        await (
          await get(
            "/openings/" + delayed.item.id + "/application-options",
            student,
          )
        ).json(),
      ).toMatchObject({ openCount: 1, openLimit: 3 });
      expect(
        (await (await get(roster(delayed.item), owner)).json()).responseRate,
      ).toEqual({ onTime: 0, measured: 1, percent: 0 });
    } finally {
      await worker.close();
      await events.close();
      await queue.obliterate({ force: true });
      await queue.close();
    }
  }, 60000);
}
