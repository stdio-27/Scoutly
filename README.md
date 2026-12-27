# Scoutly

Scoutly is a multi-tenant talent portal built around proof of work. The initial workspace contains a Next.js web app, a NestJS API, a BullMQ worker using the same NestJS application module, and a shared TypeScript package.

## Local setup

Use Node.js 24, pnpm 11.25.0, and Docker with Compose v2 or newer.

1. Run `pnpm install`.
2. Copy `.env.example` to `.env` to override local defaults. Keep the database URLs and S3 credentials in sync with the corresponding Compose settings.
3. Run `docker compose up -d --wait`.
4. Run `pnpm db:setup:local` to migrate PostgreSQL and configure the restricted app login.
5. Run `pnpm dev`.

| Service              | Address                                       |
| -------------------- | --------------------------------------------- |
| Web and API status   | http://localhost:3000                         |
| API health           | http://localhost:3001/health                  |
| Swagger UI           | http://localhost:3001/docs                    |
| MinIO API / console  | http://localhost:9000 / http://localhost:9001 |
| Mailpit SMTP / inbox | localhost:1025 / http://localhost:8025        |
| PostgreSQL / Redis   | localhost:15432 / localhost:6380              |

Compose builds the pinned MinIO Community release from upstream source on the first run. PostgreSQL initializes the `vector` and `pg_trgm` extensions when its data volume is created. If you change `POSTGRES_HOST_PORT` or `REDIS_HOST_PORT`, update the corresponding database URLs or `REDIS_URL` to match. The worker logs when its Redis connection is ready. The HTTP health endpoint reports API liveness. If you change `API_PORT`, set `API_BASE_URL` to the matching URL.

Stop the development processes with Ctrl+C and stop the infrastructure with `docker compose down`. Named volumes retain service data.

## Checks and OpenAPI

Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` from the workspace root. The pre-commit hook runs lint and formatting checks.

Run `pnpm generate:api` after editing API routes or response types. Commit the updated OpenAPI document and generated client types with the API changes. CI checks that generation leaves both files unchanged. The shared package exposes a typed fetch client and Zod response validation.

## Database and tenancy

`DATABASE_URL` is for the unprivileged `scoutly_app` runtime login. Keep `DATABASE_ADMIN_URL` in the migration environment. Outside local development, run `pnpm db:migrate` with the separate deployment credential and provision the `scoutly_app` password using your database administration tooling. The migrations enable `vector`, `pg_trgm`, and forced row-level security on all core tables.

Use `DatabaseService.withRequestTransaction` for tenant data access. Pass an identity from the trusted authentication layer or `null` for an anonymous request. Run all queries through the transaction client supplied to the callback. The helper validates the context and sets `app.user_id`, `app.role`, and `app.college_id` only for that transaction. PostgreSQL trusts these settings from the application, so never construct the identity from request parameters. Protected HTTP handlers get this transaction through the tenancy interceptor after the auth guard verifies the session.

Run `pnpm test:rls` after local database setup. The suite uses `DATABASE_ADMIN_URL` to create and migrate a temporary database, exercises it through `DATABASE_URL` as `scoutly_app`, and removes the database afterward. The CI workflow provisions its own PostgreSQL service for the same checks.

## Email sign-in

The API uses the configured web origin for credentialed CORS and checks the exact Origin on cookie-authenticated mutations. Redis applies independent limits for authentication, data rights, uploads, ordinary reads and writes. Set the `ROUTE_*_PER_MINUTE` variables in `.env.example` to tune these budgets.

Publish policy text and set its matching `AUTH_TERMS_VERSION` and `AUTH_PRIVACY_VERSION` on the API. Changing either version re-prompts signed-in accounts before they can use authenticated product routes. Consent records are append-only by account, document and version.

Run `pnpm db:setup:local` to apply the authentication migration and seed NIT Silchar. Open [Scoutly](http://localhost:3000/login) to request a code and [Mailpit](http://localhost:8025) to read it in local development. Use the hostname in `AUTH_ORIGIN` consistently. The auth API requires that Origin for state-changing requests and sends Secure, HttpOnly, SameSite=Lax cookies.

A verified mailbox on `nits.ac.in` or a proper subdomain earns the **college email verified** label. Known department labels suggest a profile value, which is saved only after student confirmation. Recruiter self-signup uses a non-free-mail address and creates a pending recruiter with a provisional organization named for that address's domain.

The OTP request returns the same response for existing and new addresses. OTPs expire in ten minutes, allow five attempts, and are replaced when a new code is issued. Signup and login deliver codes directly through SMTP. Redis stores keyed hashes and metadata, and a short refresh grace window allows a concurrent request to retry without invalidating the winning response. A token reused after that window revokes its entire session family.

Set a unique `AUTH_SECRET` and an HTTPS `AUTH_ORIGIN` in production. For a deployed Next.js proxy, configure `AUTH_PROXY_SECRET` on both servers and set `AUTH_CLIENT_IP_HEADER` to a header overwritten by your trusted ingress. Without that configuration, the API rate-limits by the address of its direct peer.

Set `PRIVACY_GRIEVANCE_EMAIL` to a monitored production inbox. The public privacy notice lists this address, what Scoutly uses data for, and its retention periods. Deploy updates to the notice together with the appropriate `AUTH_PRIVACY_VERSION` so existing users see the new text before accepting it.

New students and recruiters declare that they are at least 18 when requesting their sign-up code. Send `ageConfirmed: true` on those requests. The service records the declaration time when the mailbox is verified.

The local `pnpm test:rls` suite uses both PostgreSQL and Redis. It covers auth API behavior, the scope of the pre-identity function, and tenancy policies.

## Student profiles and projects

Open **Edit profile and projects** from the student account. The completeness score counts a custom handle, headline, bio, department, graduation year, profile skills, and at least one published project.

Projects have their own skills. Add them in the project editor to attach skills to the work that demonstrates them. New skills enter the shared catalog when saved. Autocomplete matches names case-insensitively, and equivalent spellings that differ only in case or whitespace share one entry.

Public profiles are available at `/s/<handle>` and show published projects. Hidden and recruiters-only profiles return HTTP 404 on the public route. The editor previews unsaved changes. During sign-in, users accept the versioned terms and privacy notice. Scoutly records one acceptance per document version.

## Project images and GitHub import

Run `pnpm db:setup:local` and `pnpm storage:setup:local` after starting Compose. The storage command creates the private bucket if needed and installs a one-day lifecycle expiration on `pending/`, preserving other lifecycle rules. Configure the object store to permit browser PUT requests from `AUTH_ORIGIN` with `Content-Type`. Set `S3_FORCE_PATH_STYLE` for your storage endpoint.

Edit a saved project to upload PNG, JPEG, or WebP images up to 5 MB. The API checks file signatures and dimensions, then re-encodes accepted still images as WebP without metadata. Only finalized object keys are attached to projects. Read URLs and upload URLs expire after five minutes. Set `PROJECT_UPLOAD_LIMIT`, `STUDENT_UPLOAD_LIMIT`, and `IMAGE_MAX_DIMENSION` to override the defaults.

To enable real GitHub import, configure `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and a server-owned read credential in `GITHUB_SERVER_TOKEN`. Register `<AUTH_ORIGIN>/account/github/callback` as the OAuth callback and run the BullMQ worker. OAuth verifies which GitHub account the student controls. Scoutly discards the OAuth access token immediately after verification and uses the separate server credential to fetch only public repositories from that account.

Open **Import from GitHub** in the project editor. The default import skips forks and archived repositories. You can select individual skipped repositories after the first import. Drafts preserve their GitHub provenance and stay unpublished until reviewed. Suggested skills become project skills only when you add them. Disconnect GitHub to keep or delete unpublished imported drafts.

GitHub integration tests use a mock with a real BullMQ worker. To include the real MinIO upload cases, configure the local bucket and set `RUN_STORAGE_TESTS=1` before running `pnpm test:rls`.

## Recruiter onboarding and platform administration

Recruiters sign up with a company email. From their account page, they complete a company profile or join the existing organization for their verified email domain. Each recruiter goes through review separately. Their account shows Pending, Approved, or Rejected and displays the review reason. Protected student profile reads require approval on every request. Public profile pages retain their anonymous visibility rules.

Platform administrators sign in with the existing email-code flow and manage the approval queue, colleges, invitations, and user suspensions from their account page. Run the BullMQ worker for approval, rejection, and invitation emails. Invitations provision an account for a new email on the college's domain or a proper subdomain. The invited admin signs in with that address to verify the mailbox.

Bootstrap the first platform administrator through the database administration environment after migrations. Use an email you control and then sign in using the existing-account option.

```sql
INSERT INTO public.users (email, role)
VALUES ('platform-admin@example.test', 'platform_admin');
```

## Recruiter discovery

Approved recruiters can open **Discover students** from their account. Search matches profile headlines and bios, published project titles and descriptions, and explicit skills. Use the skill mode to require all or any of the supplied skills. Filters can also be combined with graduation year, department, college, and published project availability.

`RECRUITER_SCOPE=all` is the default and covers visible profiles at active colleges. Set it to `opted_in` to limit both search and recruiter detail views to colleges enabled in **College discovery opt-ins** by a platform administrator. Colleges start opted out. Public profile visibility is independent of this recruiter setting.

Search results use relevance followed by a stable profile ID. The API accepts repeated `skills` query parameters and returns a cursor for the next page. `DISCOVERY_REQUESTS_PER_MINUTE` defaults to 60 searches per recruiter per minute. Profile detail views write audit records.

The discovery migration builds its search index for existing profiles. Profile and published project changes update it in the same database transaction. The discovery benchmark uses the administrator connection to prepare its disposable 5,000-profile fixture and run `ANALYZE`. The eight warm-ups and 32 timed requests go through the authenticated HTTP API, which queries as `scoutly_app` with RLS active. CI runs the benchmark in its own test process with the same p95 target of under 500 ms.

Run `pnpm --filter @scoutly/api build` and then `node apps/api/scripts/discovery-diagnostics.mjs <approved-recruiter-uuid>` from the repository root to inspect the configured development database. Pass optional search query strings as additional arguments. The script prints catalog metadata and `EXPLAIN (ANALYZE, BUFFERS)` plans using `scoutly_app` with RLS active. Use synthetic data for diagnostics because plans can include query literals.

## Proof-Matched Openings

Approved recruiters open **Your openings** from their account to write a requirement brief. Set a pay range with currency and period or mark the opening unpaid, set a response deadline, and add a must-have skill with expected proof before publishing. `OPENING_MAX_RESPONSE_DEADLINE_DAYS` defaults to 90. Recruiters can edit drafts and paused openings. Published openings can be paused or closed, paused openings can be republished or closed, and only drafts can be deleted.

Students open **Browse openings** to see published briefs whose closing time has not passed. If the recruiter supplies both graduation years and departments, the student's profile has to match both. A blank list allows any value, and department matching ignores case. The detail page shows what the student would do in the first 30 days and what proof the recruiter expects for each skill.

The API exposes recruiter management at `/recruiter/openings` and student listing and detail at `/openings`. PostgreSQL row-level policies enforce opening ownership and student eligibility on both briefs and requirements. The integration suite checks publication, state transitions, and direct access through the restricted application role.

## Matching openings

Students can open **Openings for you** to see scores and evidence by requirement. Add a graduation year and department to get scores. A published project tagged with the skill can prove it. Detected languages also count for published imports from a currently verified GitHub connection when the repository is neither forked nor archived. Repository topics and suggested skills require explicit confirmation before counting. A profile skill without project evidence is a claim.

Student opening pages use a short-lived score snapshot and a keyset cursor. They sort by score across pages, with opening ID as the tie-breaker. Refresh the first page to see recomputed scores. Each page rechecks opening visibility and eligibility. Expired cursors and cursors from an older scoring version ask the student to start again. Configure the snapshot lifetime with `MATCH_LIST_SNAPSHOT_MINUTES`.

Approved recruiters can view ranked matches for their published openings under **Your openings**. Rankings honor `RECRUITER_SCOPE` and omit hidden profiles and candidates with zero weighted must-have coverage. Blind-first rankings show a per-opening candidate ID and mask student profile and college details. Rankings use cursor pagination.

Run the BullMQ worker to calculate matches locally. Matching uses unweighted requirement counts with configurable credit per status. `MATCH_PROVEN_WEIGHT` defaults to 1, `MATCH_CLAIMED_WEIGHT` to 0.4, and `MATCH_NICE_BONUS_POINTS` to 5. Nice-to-have credit applies only when weighted must-have coverage is positive. Scores are capped at 100. The worker checks for changes every `MATCH_SWEEP_INTERVAL_MS` milliseconds (default 5000) and processes up to `MATCH_BATCH_SIZE` pairs per sweep (default 50). Project saves allow up to `PROJECT_SKILL_LIMIT` distinct canonical skills (default 12).

Deploy the API and worker with the same scoring configuration. A worker starting with new scoring weights activates a new score version and recomputes results. API responses only use the version configured for that API instance. Bump the scoring rules version when scoring or accepted evidence changes.

## Applying with proof

Choose **Apply with proof** from a published opening. Select one to three of your published projects, map them to the requirements they prove, and confirm who can see the submission. The optional note accepts up to 300 characters. **My applications** shows status, the response deadline, feedback, and any closure notice. An opening accepts one application per student.

`APPLICATION_OPEN_LIMIT` defaults to 3. Submitted, shortlisted, and invited applications count toward the limit until they are connected, declined, withdrawn, or expired. `APPLICATION_MIN_MUST_COVERAGE` defaults to 0.5. Only the must-have requirements proven by the attached projects count toward that limit.

The approved recruiter who owns the opening can open **Review applications** to see submissions ranked by their match scores at the time of applying. Blind-first reviews show requirement summaries. Shortlisting reveals the applicant’s handle, college, note, and attached project titles. The blind-first review keeps project summaries, links, and contact details private. The full profile’s visibility settings still apply. The submission preserves requirement wording and project summaries and marks proof whose project has changed, been unpublished, or been deleted.

Run the BullMQ worker to schedule response deadlines and catch missed jobs. `APPLICATION_SWEEP_INTERVAL_MS` defaults to 15000. The first shortlist, invite, or decline records the response. Unanswered applications expire after the response deadline. A paused opening blocks new applications, and a closed or filled opening ends all its open applications with an in-app notice. Opening closures and withdrawals before a response are excluded from the opening’s response rate.

## Your data

Use **Your data** to download a private JSON export or request deletion. An existing-account email code also opens data settings while newer policies are pending. Deletion disables sign-in immediately. The BullMQ worker purges the account and its tracked uploads after 30 days. Keep the worker running and monitor failed `privacy.sweep` jobs. Shared application history and audit entries can remain, with account references removed.

Run the real privacy HTTP scenarios with `pnpm --filter @scoutly/api test:privacy:e2e` after local PostgreSQL, Redis and MinIO are ready and `pnpm storage:setup:local` has configured the bucket. The suite uses the production Nest routes, a fresh database with RLS and real storage. It captures OTPs in the test process and advances the purge deadline to exercise the job without waiting 30 days.

During a Redis outage, the policy notice and the liveness endpoint `/health` stay available. Requests that need session verification or rate limits return HTTP 503, including sign-in and public profile reads. Monitor Redis health independently of API liveness.

## Logs and error reporting

The API and worker emit JSON operational events. API responses include a generated `X-Request-Id` for correlation. Set `SENTRY_DSN` to an HTTPS project DSN to send allowlisted error events. Application logs and Sentry events exclude request content and user identifiers.

See [operations](docs/OPERATIONS.md) for backups, restore drills and incident response.

## Contacts and notifications

Students can block recruiters from **Contacts**. A block stops new contact and mutual reveal and hides the student from the recruiter's authenticated discovery and application review. Reports are available on profiles, openings and recruiter contact cards. Platform administrators can review or dismiss reports from **Moderation queue**.

Use **Contacts** to choose which details to share and manage requests. Students and recruiters can each share their verified email, phone, and LinkedIn profile. Recruiter preferences belong to the individual recruiter at their organization. Both parties must agree before either can reveal the fields the other currently shares. Each person can revoke agreement or remove a shared field. Details someone has already seen cannot be un-seen. Reveal requests are audited and use `Cache-Control: no-store`.

Applying with proof and consenting to contact are separate choices. Students can give optional contact consent on the application or give it when they accept an invite. A blind-first application must be shortlisted before an invite. Accepting an invite connects the application, declining it withdraws the application, and invite expiry expires the application. All three outcomes free an open-application slot. Closing or filling an opening expires pending invitations and open applications. Accepted connections retain their agreement and sharing settings.

Approved recruiters can request contact or save a student from their visible discovery profile. **Saved students** follows current visibility and `RECRUITER_SCOPE`. Students can initiate outreach from eligible non-blind openings. The student activity summary aggregates recruiter profile views and contact requests by organization over `CONTACT_ACTIVITY_DAYS` days. It suppresses organizations when the student has a still-masked blind-first application with them.

The notification bell shows in-app notices. Optional email alerts can be turned off from **Notifications**. Consent and security messages remain enabled. Email subjects and bodies are generic and link to Scoutly. The email recipient address is resolved at delivery. Notification jobs and the outbox carry identifiers.

Run the API and BullMQ worker together. The API commits contact changes, notices, and outbox records in one transaction. The worker retries dispatch with stable job IDs, schedules expiry jobs, and also sweeps overdue requests. Failed outbox records reaching `OUTBOX_MAX_ATTEMPTS` are kept with `dead_at` set and logged by event ID. Inspect `id`, `event_type`, `attempts`, and `dead_at` on `contact_outbox` through the database operations account. Processed events are deleted after `OUTBOX_RETENTION_HOURS`. Historic closure and deadline notices are backfilled in-app with email delivery skipped. Existing pending invitations are backfilled without either party's contact consent. Set the PostgreSQL session option `scoutly.contact_expiry_hours` in the migration connection if the rollout uses a different legacy invite expiry from the 168-hour default.

The contact limits and worker intervals are in `.env.example`. `CONTACT_INVITES_PER_DAY` and `CONTACT_OUTREACH_PER_DAY` use rolling 24-hour windows. `CONTACT_EXPIRY_HOURS` sets the lifetime of new requests. `CONTACT_REVEALS_PER_MINUTE` and `NOTIFICATION_EMAILS_PER_DAY` cap reveal requests and email delivery.

### Contact encryption key backup and rotation

Generate a dedicated random 32-byte hex `CONTACT_ENCRYPTION_KEY` and configure the same keyring on every API and worker. Production startup rejects missing keys and keys reused from other configured credentials. Phone and LinkedIn use AES-256-GCM with a fresh nonce per write. New ciphertext embeds a key ID derived from the first 32 hex characters of the SHA-256 digest of the decoded key bytes.

1. Back up each key and its ID in the secret manager with restricted restore access. Track which database backups require which keys. Test restoring into an isolated environment with the matching keyring.
2. During a maintenance window, stop the API and worker, move the previous active key into `CONTACT_ENCRYPTION_RETIRED_KEYS` (a JSON array of hex keys), and set `CONTACT_ENCRYPTION_KEY` to the newly generated key. If the database contains legacy `v1` ciphertext without an ID, set `CONTACT_ENCRYPTION_LEGACY_KEY_ID` to the ID of the key that originally encrypted those rows. Deploy the same configuration everywhere before restarting.
3. Verify that existing preferences can be read and new writes use the new key ID. To retire the old key from the live keyring, re-encrypt its remaining rows with a restricted maintenance job that checks round-trips and row counts. Remove the live key only after checking that all non-null fields use available key IDs. Keep old keys and legacy mappings in the secret manager until the last dependent backup expires. Never paste keys or decrypted contact values into command logs or tickets.

## Paging account data

List endpoints accept `limit` and `cursor`. `LIST_MAX_PAGE_SIZE` defaults to 100. Repeat a list request with its `X-Next-Cursor` to read the next page. The cursor is opaque and applies only to that list. Discovery and recruiter rankings return their existing `nextCursor` in the JSON response.

The data-rights export bounds each collection to the requested page size. Download parts until `nextCursor` is null. To reconstruct a full export, concatenate the items in each collection across the parts. Keep the export files private.

## Demo data

Apply migrations and configure the local services before running `pnpm seed`. Set `SEED_ALLOW=1` and `SEED_DATABASE_URL` explicitly in the current shell. Use a dedicated local or staging connection with permission to bootstrap synthetic users and recruiters, then assume the existing `scoutly_app` role in that database. For a disposable local database, its local migration connection can be used for this command. Point `DATABASE_URL` at the restricted runtime role on the same database. Both seed commands refuse production.

Run `pnpm seed:reset` with the same settings to remove demo records and tracked uploads. The reset checks reserved account IDs and refuses the operation if a real recruiter, applicant, or contact has linked records in the demo dataset. Shared colleges and skill definitions remain available.

The fixtures use reserved `seed.invalid` email addresses and `seed-` handles. Profile edits, project creation, opening publication, applications, invitations and consent run through Scoutly's services. GitHub drafts use synthetic repository metadata. Demo notification email is disabled.

## Browser tests

Run `docker compose up -d --wait`, `pnpm exec playwright install chromium`, and `pnpm e2e`. The runner builds and starts the real web, API, and worker with PostgreSQL, Redis, MinIO and Mailpit. Add `--headed` to show the browser. [Journey coverage and debugging](docs/E2E.md)
