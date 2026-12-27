import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  browserApi,
  fixtureAdmin,
  mailFor,
  recruiterAccount,
  signIn,
  studentEmail,
} from "./fixtures.mjs";

const direct = (page, path, method, data) =>
  browserApi(page, process.env.SCOUTLY_E2E_API + path, method, data);

async function data(response, status) {
  expect(response.status(), await response.text()).toBe(status);
  return response.json();
}

const proofTitle = "Synthetic typed demo";
const proofLink = "https://example.test/typed-demo";
const claim = "SQL";
const proven = "TypeScript";
const gap = "Rust";

async function participants(browser, recruiter, profile = true) {
  const recruiterEmail = await recruiterAccount(recruiter, browser);
  const student = await browser.newPage();
  const email = studentEmail();
  await signIn(student, email, "student");
  const handle = "candidate-" + randomUUID();
  if (profile) {
    await data(
      await browserApi(student, "/api/editor/profile", "PUT", {
        handle,
        headline: "Synthetic applicant",
        bio: "",
        department: "Computer Science and Engineering",
        graduationYear: 2028,
        visibility: "recruiters_only",
        skills: [claim],
      }),
      200,
    );
    await data(
      await browserApi(student, "/api/editor/projects", "POST", {
        title: proofTitle,
        description: "Real matching input",
        techStack: [],
        repoUrl: proofLink,
        demoUrl: null,
        status: "published",
        skills: [proven],
      }),
      200,
    );
  }
  return { student, email, handle, recruiterEmail };
}

async function opening(recruiter, label, required = [proven], extras = {}) {
  const response = await data(
    await direct(recruiter, "/recruiter/openings", "POST", {
      title: label + " " + randomUUID().slice(0, 8),
      type: "internship",
      first30Days: "Build the first proof",
      payIsZero: true,
      responseDeadlineDays: 5,
      requirements: required.map((skill) => ({
        skill,
        kind: "must",
        proofExpected: "Show a working example",
      })),
      ...extras,
    }),
    201,
  );
  return data(
    await direct(
      recruiter,
      "/recruiter/openings/" + response.id + "/publish",
      "POST",
    ),
    200,
  );
}

const options = async (student, item) =>
  data(
    await direct(student, "/openings/" + item.id + "/application-options"),
    200,
  );
const review = (recruiter, item, application, action) =>
  direct(
    recruiter,
    "/recruiter/openings/" +
      item.id +
      "/applications/" +
      application.id +
      "/review",
    "POST",
    { action },
  );
async function submit(student, item, note = "") {
  const { consent, requirements } = await options(student, item);
  const requirement = requirements.find(({ evidence }) => evidence.length);
  return direct(student, "/openings/" + item.id + "/applications", "POST", {
    consent: true,
    consentVersion: consent.version,
    note,
    proofs: [
      {
        requirementId: requirement.requirementId,
        projectId: requirement.evidence[0].projectId,
      },
    ],
  });
}

test("J6 openings are sorted by score with evidence and incomplete-profile feedback", async ({
  browser,
  page,
}) => {
  const { student } = await participants(browser, page);
  try {
    const lower = await opening(page, "Mixed coverage", [proven, claim, gap]);
    const higher = await opening(page, "Strong coverage");
    const mismatched = await opening(page, "Different cohort", [proven], {
      eligibleGraduationYears: [2040],
    });
    await expect
      .poll(
        async () => {
          const results = await data(
            await direct(student, "/matches/openings"),
            200,
          );
          return results
            .filter(({ openingId }) =>
              [lower.id, higher.id].includes(openingId),
            )
            .map(({ state }) => state);
        },
        { timeout: 25000 },
      )
      .toEqual(["scored", "scored"]);
    await student.goto("/account/student/openings");
    await expect(
      student.getByRole("link", { name: higher.title }),
    ).toBeVisible();
    const titles = (
      await student.getByRole("heading", { level: 2 }).allTextContents()
    ).map((text) => text.trim());
    expect(titles.indexOf(higher.title)).toBeGreaterThanOrEqual(0);
    expect(titles.indexOf(higher.title)).toBeLessThan(
      titles.indexOf(lower.title),
    );
    await expect(
      student.getByRole("link", { name: mismatched.title }),
    ).toHaveCount(0);
    await student.goto("/account/student/openings?limit=1");
    await expect(
      student.getByRole("link", { name: higher.title }),
    ).toBeVisible();
    await expect(student.getByRole("link", { name: lower.title })).toHaveCount(
      0,
    );
    await student.getByRole("link", { name: "Next page" }).click();
    await expect(
      student.getByRole("link", { name: lower.title }),
    ).toBeVisible();
    await expect(student.getByRole("link", { name: higher.title })).toHaveCount(
      0,
    );
    await student.getByRole("link", { name: lower.title }).click();
    await expect(
      student.getByRole("heading", { name: "Skills and expected proof" }),
    ).toBeVisible();
    await expect(
      student.getByRole("heading", { name: "First 30 days" }),
    ).toBeVisible();
    for (const status of ["Proven", "Claimed", "Gap"])
      await expect(student.getByText(status, { exact: true })).toBeVisible();
    await expect(
      student.getByRole("link", { name: "Evidence on example.test" }),
    ).toHaveAttribute("href", proofLink);

    const incomplete = await browser.newPage();
    try {
      await signIn(incomplete, studentEmail(), "student");
      await incomplete.goto("/account/student/openings/" + lower.id);
      await expect(
        incomplete.getByText(/Complete your profile with your graduation year/),
      ).toBeVisible();
      await expect(
        incomplete.getByRole("link", { name: "Evidence on example.test" }),
      ).toHaveCount(0);
    } finally {
      await incomplete.context().close();
    }
  } finally {
    await student.context().close();
  }
});

test("J7 proof consent, coverage, blind review and withdrawal enforce application limits", async ({
  browser,
  page,
}) => {
  const { student, email, handle } = await participants(browser, page);
  const note = "Anonymous project context";
  try {
    const item = await opening(page, "Blind application", [proven], {
      blindFirst: true,
    });
    expect((await direct(page, "/recruiter/students/" + handle)).status()).toBe(
      200,
    );
    const priorActivity = await data(
      await direct(student, "/me/contacts/activity"),
      200,
    );
    expect(priorActivity.some(({ views }) => views > 0)).toBe(true);
    const { consent, openLimit } = await options(student, item);
    await student.goto("/account/student/openings/" + item.id + "/apply");
    await expect(
      student.getByText(/Avoid names, contact details/),
    ).toBeVisible();
    await expect(
      student.getByText(/Attach one to three published projects/),
    ).toBeVisible();
    const send = student.getByRole("button", { name: "Submit application" });
    await expect(send).toBeDisabled();
    await student
      .getByRole("checkbox", { name: proofTitle, exact: true })
      .check();
    await expect(send).toBeDisabled();
    await student
      .getByRole("checkbox", { name: consent.text, exact: true })
      .check();
    await student.getByLabel("Optional note").fill(note);
    const submitted = student.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith(item.id + "/applications"),
    );
    await send.click();
    const application = await data(await submitted, 201);
    const sent = await data(await direct(student, "/me/applications"), 200);
    expect(sent.find(({ id }) => id === application.id)).toMatchObject({
      consentVersion: consent.version,
      consentText: consent.text,
      consentAt: expect.any(String),
    });
    expect(
      await data(await direct(student, "/me/contacts/activity"), 200),
    ).toEqual([]);

    const reviewPath =
      "/account/recruiter/openings/" + item.id + "/applications";
    await page.goto(reviewPath);
    await expect(
      page.getByRole("heading", { name: /^Applicant [a-f0-9]{8}$/ }),
    ).toBeVisible();
    const college = "National Institute of Technology Silchar";
    const absent = ["@" + handle, college, proofTitle, note, email];
    for (const text of absent)
      await expect(page.getByText(text, { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /repository|evidence/i }),
    ).toHaveCount(0);
    expect((await review(page, item, application, "invite")).status()).toBe(
      409,
    );
    expect((await review(page, item, application, "shortlist")).status()).toBe(
      200,
    );
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "@" + handle }),
    ).toBeVisible();
    await expect(page.getByText(college, { exact: true })).toBeVisible();
    await expect(page.getByText(proofTitle, { exact: true })).toBeVisible();
    await expect(page.getByText(note, { exact: true })).toBeVisible();
    await expect(page.getByText(email, { exact: true })).toHaveCount(0);
    await expect(page.locator('a[href="' + proofLink + '"]')).toHaveCount(0);

    const low = await opening(page, "Below evidence coverage", [
      proven,
      gap,
      "Python",
    ]);
    expect((await submit(student, low)).status()).toBe(400);
    for (let count = 1; count < openLimit; count++) {
      const more = await opening(page, "Application slot");
      expect((await submit(student, more)).status()).toBe(201);
    }
    const beyond = await opening(page, "Beyond the cap");
    const denial = await submit(student, beyond);
    expect(denial.status()).toBe(409);
    expect(await denial.text()).toContain("limit of open applications");
    expect((await options(student, beyond)).openCount).toBe(openLimit);
    expect(
      (
        await direct(
          student,
          "/me/applications/" + application.id + "/withdraw",
          "POST",
        )
      ).status(),
    ).toBe(200);
    expect((await submit(student, beyond)).status()).toBe(201);
    await student.goto("/account/student/applications");
    await expect(
      student.getByRole("heading", { name: "My applications" }),
    ).toBeVisible();
    const withdrawn = student
      .getByRole("article")
      .filter({ hasText: item.title });
    await expect(withdrawn).toContainText("Withdrawn");
    await expect(withdrawn).toContainText(note);
    await expect(
      withdrawn.getByRole("button", { name: "Withdraw" }),
    ).toHaveCount(0);
  } finally {
    await student.context().close();
  }
});

test("J9 blocking, moderation and deletion remove recruiter access", async ({
  browser,
  page,
}) => {
  const { student, handle } = await participants(browser, page);
  try {
    const item = await opening(page, "Moderation fixture");
    const application = await data(await submit(student, item), 201);
    expect((await review(page, item, application, "shortlist")).status()).toBe(
      200,
    );
    const roster = "/recruiter/openings/" + item.id + "/applications";
    expect(await (await direct(page, roster)).text()).toContain(proofTitle);
    const profile = "/recruiter/students/" + handle;
    expect((await direct(page, profile)).status()).toBe(200);

    const report = "Synthetic review " + randomUUID();
    expect(
      (
        await direct(student, "/me/safety/reports", "POST", {
          targetType: "opening",
          reference: item.id,
          reason: "other",
          notes: report,
        })
      ).status(),
    ).toBe(204);
    expect((await direct(student, "/admin/moderation")).status()).toBe(403);
    const admin = await fixtureAdmin(browser);
    try {
      const queue = await data(await direct(admin, "/admin/moderation"), 200);
      const entry = queue.find(({ notes }) => notes === report);
      expect(entry).toBeDefined();
      expect(
        (
          await direct(admin, "/admin/moderation/" + entry.id, "PATCH", {
            status: "reviewed",
          })
        ).status(),
      ).toBe(204);
      expect(
        await (await direct(admin, "/admin/moderation")).text(),
      ).not.toContain(report);
    } finally {
      await admin.context().close();
    }

    const invite = await data(
      await direct(page, "/me/contacts/recruiter-outreach", "POST", {
        handle,
        message: "Synthetic request",
        consent: true,
      }),
      200,
    );
    const activity = await data(
      await direct(student, "/me/contacts/activity"),
      200,
    );
    expect(activity).toHaveLength(1);
    expect(activity[0]).toMatchObject({
      views: expect.any(Number),
      contacts: 1,
    });
    expect(activity[0].views).toBeGreaterThan(0);
    expect(Object.keys(activity[0]).sort()).toEqual([
      "contacts",
      "organization",
      "organizationId",
      "views",
    ]);
    expect(
      (
        await direct(student, "/me/safety/blocks/" + invite.id, "POST")
      ).status(),
    ).toBe(204);
    const unavailable = await direct(page, profile);
    expect(unavailable.status()).toBe(404);
    expect(await unavailable.text()).toBe(
      await (
        await direct(page, "/recruiter/students/unknown-" + randomUUID())
      ).text(),
    );
    const observer = await browser.newPage();
    try {
      await recruiterAccount(observer, browser);
      const next = await opening(observer, "Deletion fixture");
      const otherApplication = await data(await submit(student, next), 201);
      expect(
        (await review(observer, next, otherApplication, "shortlist")).status(),
      ).toBe(200);
      const otherRoster = "/recruiter/openings/" + next.id + "/applications";
      const beforeDeletion = await data(
        await direct(observer, otherRoster),
        200,
      );
      expect(beforeDeletion.applications).toEqual([
        expect.objectContaining({
          handle,
          proofs: expect.arrayContaining([
            expect.objectContaining({
              project: expect.objectContaining({ title: proofTitle }),
            }),
          ]),
        }),
      ]);
      expect((await direct(observer, profile)).status()).toBe(200);
      expect(
        (
          await direct(student, "/me/privacy/deletion", "POST", {
            confirm: "DELETE",
          })
        ).status(),
      ).toBe(202);
      const afterDeletion = await data(
        await direct(observer, otherRoster),
        200,
      );
      expect(afterDeletion.applications).toEqual([]);
      expect((await direct(observer, profile)).status()).toBe(404);
      const discovery = await data(
        await direct(observer, "/discovery/students?q=" + handle),
        200,
      );
      expect(discovery.items.some((result) => result.handle === handle)).toBe(
        false,
      );
    } finally {
      await observer.context().close();
    }
  } finally {
    await student.context().close();
  }
});

test("J8 mutual contact reveal is revocable and invitation notices stay private", async ({
  browser,
  page,
}) => {
  const { student, email, handle, recruiterEmail } = await participants(
    browser,
    page,
  );
  const studentPhone = "+91 555 012 1212";
  const recruiterPhone = "+91 555 082 9898";
  try {
    const base = "/me/contacts";
    for (const [actor, phone] of [
      [student, studentPhone],
      [page, recruiterPhone],
    ]) {
      expect(
        (
          await direct(actor, base + "/preferences", "PUT", {
            shareEmail: true,
            phone,
            linkedin: null,
          })
        ).status(),
      ).toBe(200);
    }
    const item = await opening(page, "Private contact", [proven], {
      blindFirst: true,
    });
    const application = await data(await submit(student, item), 201);
    expect((await review(page, item, application, "shortlist")).status()).toBe(
      200,
    );
    for (let retry = 0; retry < 2; retry++) {
      expect((await review(page, item, application, "invite")).status()).toBe(
        200,
      );
    }
    const requests = await data(await direct(student, base), 200);
    const contact = requests.find(
      (request) => request.applicationId === application.id,
    );
    expect(contact).toMatchObject({
      state: "pending",
      canReveal: false,
      myConsent: false,
    });
    const path = base + "/" + contact.id;
    const reveal = (actor) => direct(actor, path + "/reveal", "POST");
    const previous = await reveal(page);
    expect(previous.status()).toBe(403);
    expect(previous.headers()["cache-control"]).toBe("no-store");
    expect(
      (
        await direct(student, path + "/decision", "POST", { action: "accept" })
      ).status(),
    ).toBe(409);

    await expect
      .poll(
        async () => {
          const messages = await mailFor(email);
          return messages.filter(({ Text }) => Text?.includes("/account/"))
            .length;
        },
        { timeout: 25000 },
      )
      .toBeGreaterThan(0);
    const notices = (await mailFor(email)).filter(({ Text }) =>
      Text?.includes("/account/"),
    );
    for (const { Text, Subject } of notices)
      for (const value of [
        email,
        handle,
        proofTitle,
        studentPhone,
        recruiterPhone,
        recruiterEmail,
      ])
        expect(Text + Subject).not.toContain(value);
    await student.goto("/account");
    await expect(
      student.getByRole("link", { name: /Notifications, \d+ unread/ }),
    ).toBeVisible();
    await student
      .getByRole("link", { name: /Notifications, \d+ unread/ })
      .click();
    await expect(
      student.getByRole("heading", { name: "Notifications" }),
    ).toBeVisible();
    const { items: inbox } = await data(
      await direct(student, "/me/notifications"),
      200,
    );
    expect(
      inbox.filter(
        ({ href, reason }) =>
          href.includes("contacts") && reason === "contact_pending",
      ),
    ).toHaveLength(1);
    await student.goto("/account/contacts");
    const accept = student.getByRole("button", { name: "Accept request" });
    await expect(accept).toBeDisabled();
    await student
      .getByRole("checkbox", { name: /I agree to exchange/ })
      .check();
    await accept.click();
    const revealButton = student.getByRole("button", {
      name: "Reveal contact details",
    });
    await expect(revealButton).toBeVisible();
    await expect(
      student.getByText(recruiterPhone, { exact: true }),
    ).toHaveCount(0);
    await revealButton.click();
    await expect(
      student.getByText(recruiterPhone, { exact: true }),
    ).toBeVisible();
    await expect(
      student.getByText(recruiterEmail, { exact: true }),
    ).toBeVisible();
    const revealed = await reveal(page);
    expect(revealed.headers()["cache-control"]).toBe("no-store");
    expect(await data(revealed, 200)).toMatchObject({
      email,
      phone: studentPhone,
    });

    await student
      .getByRole("button", { name: "Revoke contact consent" })
      .click();
    await expect(
      student.getByRole("button", { name: "Grant contact consent" }),
    ).toBeVisible();
    await expect(
      student.getByText(recruiterPhone, { exact: true }),
    ).toHaveCount(0);
    const revoked = await reveal(page);
    expect(revoked.status()).toBe(previous.status());
    for (const name of ["cache-control", "content-type", "content-length"])
      expect(revoked.headers()[name]).toBe(previous.headers()[name]);
    expect(await revoked.text()).toBe(await previous.text());
  } finally {
    await student.context().close();
  }
});
