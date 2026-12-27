# Prompt 12 decisions

## Versioned policy acceptance

- Keep version 1 compatible with earlier sign-in clients and consent records. When either configured version changes, a legacy sign-in gets an authenticated session for policy review without recording consent to the changed version. Acceptance must name both current versions to prevent a stale screen from accepting unseen text.
- Allow session checks, policy review, refresh and sign-out while acceptance is pending. Gate authenticated product access at the API so an existing session cannot skip the re-prompt. Data-rights routes will also be exempt so users can exercise those rights without accepting an update.
- Deploy policy text together with its version. Consent records remain append-only and scoped to the account.

## Account export and deletion

- An existing-account email code can open data settings without accepting new policies. Export includes the account's own content and settings and excludes another party's private contact values and messages.
- Disable access immediately and purge after 30 days. Preserve the other party's application history and required audits. Detach the deleted recruiter from historical records and redact the recruiter's opening copy and contact messages in Scoutly's source records.
- Keep an upload ownership manifest after project deletion. Purge tracked objects before deleting the account and manifest so storage or database errors can be retried. Previously orphaned images have no dependable owner mapping.

## Blocking and reports

- A student blocks a recruiter from an existing contact context. This avoids exposing recruiter identities or a new people directory. Blocking prevents further interaction and mutual reveal and hides the pair from authenticated discovery, opening access and recruiter-side application review. It preserves the student's application and contact history.
- Moderation sees notes and target references in a platform-admin-only queue. The reported party receives no report details. Audit events contain the action and opaque IDs.

## Request and upload hardening

- Keep exact Origin checks and secure SameSite cookies for mutation CSRF protection. Use a single credentialed CORS origin and deny unapproved preflight methods and headers. Authenticate before applying per-account budgets. For anonymous traffic, trust forwarded addresses only when the existing proxy signature validates.
- Use independent Redis budgets and fail closed if protection is unavailable. Preserve the existing OTP and discovery limits as additional controls.
- Enforce upload byte limits during streaming, before image decoding. Store user notes as plain text with control bytes stripped. Preserve literal markup characters for the existing escaped display behavior.

## Telemetry

- Generate request IDs on the server. Record only operational fields and route classes in API and worker JSON logs. Keep nested exceptions, URL paths, query strings, user IDs, contact values, cookies, request bodies and job payloads out of telemetry.
- Send bounded, allowlisted events through Sentry's HTTPS envelope endpoint when configured. This keeps automatic instrumentation and user context collection outside the data path. Keep privileged audit records in PostgreSQL. [Sentry envelope format](https://develop.sentry.dev/sdk/foundations/envelopes/)

## Recovery operations

- Use an isolated restore and fresh Redis to avoid reviving sessions or OTPs. Reconcile recent and completed account purges before promoting a restored database or bucket.

# Prompt 12 follow-up decisions

- List responses keep their existing JSON shapes. They return an encrypted, endpoint-scoped continuation in `X-Next-Cursor`. Export cursors are also scoped to the signed-in account, and each export part advances its collections independently.
- Student opening details and match summaries share an opening cursor so the web can pair the same page of rows. Match ordering by score applies within that page.
- Send HSTS on public production responses and keep local HTTP development working. CI checks high and critical dependency advisories and runs an offline, redacted secret scan over the checked-out Git history.
- Student and recruiter sign-up require an explicit declaration. Store the recorded time with the account and bind the declaration to the single-use verification challenge. Existing users can continue to sign in. Scoutly does not collect a birth date or infer one from college data.
- Soft deletion removes the applicant from recruiter lists and interactive review immediately. RLS hides application detail and proof snapshots for inactive applicants. Internal opening closure retains access to the application state so it can finish pending transitions atomically. Hard purge removes the student's application rows and cascades to proof, ranking and saved-student rows. Audits retain opaque references and lose the deleted actor link. Moderation records referencing the profile retain their outcome and an opaque target ID.
- Keep liveness and the public policy notice available during Redis outages. Fail sign-in, session checks, and other rate-limited routes closed with a generic 503. Public profile reads retain their protection because they read tenant data and write an audit event.
- Keep the OTP challenge field allowlist exact, including the new declaration marker. Check execute grants and search paths for both sign-in signatures. The two-argument compatibility function cannot create an account, and the three-argument function still rejects unsupported roles.
- Exercise profile editing, project ownership, and public proof visibility in independent HTTP tests with their own accounts. Keep the original response, RLS, visibility, and audit checks and the existing five-second test deadline.

# Demo data

- Require explicit permission and a separate seed connection on the same database as the runtime role. Bootstrap synthetic identities and organizations before assuming the existing app role for service calls. Preserve shared college and skill data and refuse reset if non-demo actors have linked records. Use reserved addresses and disable demo email notifications.

## Browser test isolation

The browser runner uses a fresh local Compose database and a unique BullMQ queue. API and worker processes use the restricted role. Test addresses are unique and OTPs are read from the local Mailpit instance. The GitHub override accepts only a loopback origin and applies only in test mode so real provider credentials and accounts stay outside the suite.

- Give each browser run a fresh signing secret so Redis rate-limit keys from local development or a previous run cannot affect the fixtures. Bootstrap platform admins and bulk discovery records only in the disposable test database. Application actions and authorization assertions go through the real API with the app role and RLS.
- Keep sign-in verification strict. The public policy endpoint includes the grievance address for display, but the browser sends an explicit projection of the policy version fields to the verification endpoint. The browser smoke test covers the regression.
- Test deletion with a second approved recruiter who had access before deletion. A previous recruiter block would otherwise hide the same data and make the deletion assertion inconclusive.
- Production API and worker startup reject test and demo settings. The browser runner reads Compose defaults from the local example, skips the developer environment file for the API and worker, and generates GitHub mock credentials per run.
- Require seed opt-in in the invoking process. Reset refuses unmarked openings and applications linking demo and non-demo organizations or students in either direction.

## Recruiter application evidence

- Use `scoutly_context.recruiter_application_evidence(uuid)`, a SECURITY DEFINER function owned by the existing non-login, non-BYPASSRLS projection role with `search_path = pg_catalog`. PUBLIC has no execute grant. The app role can execute the function. The owner receives column grants for the evidence fields and no access to match breakdowns through those grants.
- Recheck opening ownership, recruiter approval, active account and organization, active applicant, and student blocks in SQL. Require the normal tenantless recruiter context. Join snapshots to their own application and college. Authorized applications from eligible colleges remain available through the existing opening rules.
- SQL returns no identifying evidence before a blind-first shortlist. After shortlist it omits blind-first summaries and links, and redacts recognizable contact text from the exposed evidence. The projection does not read contact preferences, verified email or ciphertext. Consensual contact reveal remains separate.
- Student application history and data export retain their own snapshot access. Project maintenance marks proof changes through its existing restricted role, and privacy purge still removes evidence by cascade. Contacts use their own request and consent data. Matching uses project and profile evidence. Recruiter list reads use the new projection, and review transitions select only the application state fields they need.
- Approved change to the deletion test. Before deletion, replace `expect((await snapshots()).proofs).toHaveLength(1)` with `expect(await visibleProof()).toHaveLength(1)`. After deletion, replace `expect(await snapshots()).toEqual({ details: [], proofs: [] })` with `expect(await visibleProof()).toHaveLength(0)`. Both counts come from the recruiter HTTP endpoint. The raw snapshot assertion now requires zero rows both before and after deletion.

## Administrative mail

- Record the audit ID in the administrative outbox in the same transaction as recruiter review or college administrator invitation. The dispatcher and delivery worker recover pending notices without the initiating request. Job payloads contain only the audit ID. Recipient lookup is restricted to the worker and to eligible pending notices.
- Serialize delivery with a row lock. The audit ID determines the SMTP Message-ID and replay after the delivery transaction commits is a no-op. The current SMTP interface has no provider idempotency key. If SMTP accepts a message before the database records delivery, a retry may resend with the same Message-ID.
- Retry enqueue and delivery failures with bounded backoff and reap delivered and dead-letter records after the shared outbox retention period.

## Student opening pagination

- Keep a short-lived, user- and college-scoped snapshot of opening IDs and current-version scores. The cursor is scoped to the student and carries the snapshot ID, score, opening ID and score version. Order scores descending, breaking ties by ascending opening ID.
- Finish a traversal using its original scores when same-version recomputation finishes. Start again to include newly eligible openings or new scores. Recheck current visibility each page, so a pause, closure, block, or eligibility change can remove an opening from an existing traversal. Reject expired and old-version cursors with instructions to reload the first page.

## Seed safety tests and browser requests

- Run the four process-spawning seed safety checks in a separate serial Vitest invocation. Keep the original assertions and give subprocess startup its own timeout. Serialize API builds that share Prisma's generated directory.
- Route generated browser clients through the existing same-origin proxy allowlists to preserve cookie handling and Origin checks. Validate captured OTP request bodies against OpenAPI in Chromium, with a negative check for the extra grievance field that caused the previous sign-in regression.

## Transaction client queries

- Prisma's relation loading can submit sibling SELECTs concurrently on one PostgreSQL transaction client. A table-only trace reproduced this for matching's profile, college, projects, skills and import-connection reads. Serialize at the adapter transaction boundary in `serial-transaction-pg.ts`, keeping the original connection, transaction, RLS context and query order. Separate transactions still use their own pooled connections.
- The no-context RLS test reads its twelve counts in one SQL statement under its original app-role context, keeping the original array-of-zeroes assertion. A real PostgreSQL probe issued three concurrent adapter calls and completed without the pg overlap warning.

## Locked dependency audit

- Keep `prisma`, `@prisma/client`, and `@prisma/adapter-pg` on 7.10.1. This is the latest stable paired Prisma 7 release. Prisma CLI 8.0.1 includes a patched MySQL driver, but the Prisma 8 workflow replaces `prisma generate` and uses a different runtime package family. Treat that as a separate migration. [Prisma PostgreSQL upgrade guide](https://www.prisma.io/docs/guides/upgrade-prisma-orm/postgresql)
- Scope the pnpm override to `prisma>mysql2` and the patched 3.x range. The lockfile resolves 3.27.0 for both audit paths. Scoutly configures PostgreSQL and the pg adapter. The MySQL driver comes from the multi-database Prisma CLI, which also appears through the client's optional CLI peer. The high-severity audit stays enabled without advisory exceptions. [mysql2 advisory](https://github.com/advisories/GHSA-f763-mv98-7rv9)
- Patch development-only `minimatch` within 11.x and BullMQ's `semver` within 7.x. Keep BullMQ 5's pinned cron-parser dependency until a compatible upgrade can be tested. Scoutly's worker uses fixed interval scheduling and has no route that accepts a cron expression. [minimatch advisory](https://github.com/advisories/GHSA-3924-r96c-gp9w) [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) [cron-parser advisory](https://github.com/advisories/GHSA-r9w7-75q6-r884)
- Local verification passed the unchanged high-severity audit gate and left one moderate finding. Prisma 7.10.1 generation and OpenAPI/client drift checks passed, all 24 migrations applied to a fresh database, and 72 unit, 58 integration/RLS, and 12 Chromium tests passed. Four production builds passed on retry. The isolated discovery benchmark measured 85 ms p95.
