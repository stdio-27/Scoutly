# Follow-up

## Project progress

- Local MVP verified at `mvp-p13a` (`091ad80`). Seed/reset and browser journey coverage are available.
- Pre-pilot branch commits with targeted verification include the recruiter evidence projection (`5465fd5`), transactional admin mail (`42b3617`), and MinIO storage audit (`f8270ff`).
- Windows pre-pilot verification passed lint, typecheck, 72 unit tests, 58 integration and RLS tests, the isolated benchmark (240 ms p95), four production builds, and 12 Chromium tests. Pagination (`0fd63a5`) has fresh-database, tenant isolation, and two-page browser coverage. The final database and browser runs emitted no overlapping `pg` query warning after `171e6a6`.
- Release gates remain open for hosted qualification, privacy and grievance ownership, and the recovery rehearsal. See the [project report](../PROJECT_REPORT.md).

- Skill aliases currently cover a small curated set. Normalized skill slugs handle differences in case, spacing, and Unicode compatibility forms. Other synonyms, abbreviations, spelling variants, visually similar characters, and punctuation variants can still create separate skill IDs. Review and migrate duplicate IDs before adding broad alias coverage. Confirm that similarly named skills are actually equivalent before merging them.
- Earlier GitHub imports stored one mixed list of languages and topics. Backfill detected languages through a verified import refresh if needed. Existing published projects can already provide evidence through explicit skill links.

## Discovery benchmark

- Remeasure text search and filter queries with 50,000 seeded profiles before onboarding more colleges. The text match operators are non-leakproof, and the measured RLS plans leave both text GIN indexes unused.

The local Windows/Docker benchmark recorded an earlier single-request maximum of 1,042 ms on unchanged `main`. In the later isolated comparison, each run seeded 5,000 profiles, ran `ANALYZE`, warmed up with eight requests, and timed 32 requests across four search variants. The previous policy measured 224 ms p50, 304 ms p95, and 424 ms maximum. Resolving the request role once per statement measured 102 ms p50, 168 ms p95, and 246 ms maximum. During the full integration run, p95 was 451 ms and one sample took 593 ms. The assertion uses p95 to account for variation between individual HTTP samples and keeps the 500 ms target.

With `scoutly_app` and RLS active, the same SQL used the college/filter B-tree and hit 253–255 cached shared buffers per plan. SQL execution for exact text, typo text, filtered text, and the no-text filter measured 192, 199, 156, and 126 ms before the change and 82, 165, 75, and 42 ms afterward. The no-text profile heap scan fell from about 112 ms to 10 ms across three loops. Text predicates still run as filters under RLS. PostgreSQL marks both match operators as non-leakproof, so these plans leave the existing full-text and trigram GIN indexes unused. [PostgreSQL 16 row security policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html)

## Repository review before Prompt 11

- Move the college directory query in `discovery.service.ts` behind the service that owns colleges. Replace the cross-module auth-account and GitHub-connection joins in `profiles.service.ts` with owner-provided evidence projections. The current SQL triggers for discovery, matching, and application invalidation couple multiple modules at the database layer. Preserve transaction atomicity when introducing typed events.
- Centralize audit writes behind a shared audited command or service where callers currently write `audit_logs` directly. Preserve atomic application audits. Admin mail already records notices transactionally and has dispatch recovery coverage.
- Review fixed product rules for deployment overrides, including OTP expiry and attempts, the one-to-three application-proof contract, and hard-coded admin and skill suggestion result caps. Add paging tests for admin lists when they can exceed their current caps. Keep fixed input shapes separate from runtime quotas.

## Contact and notification follow-up

- Extend typed transactional events to discovery, matching, profile, and project changes as their ownership boundaries are addressed. Contact and application invite transitions that must agree at commit should keep their shared transaction.
- Automate re-encryption and verification with an auditable, resumable contact-key rotation command. Key IDs and retired-key reads are supported. Until there is a command, follow the backup, restore test, and key retirement steps in the README.
- SMTP can accept an email before a worker loses its database connection. Retries keep the same Message-ID and deduplicate after the delivery state commits. Evaluate provider-side idempotency when moving notification delivery to a provider that supports it.

## Account privacy follow-up

- Run the verified `pnpm storage:audit` dry-run against the pilot bucket and review historical unreferenced objects before removal. Follow `docs/OPERATIONS.md`.

## Linux CI assumptions

- A local Debian Bookworm container passed a frozen install with Node 24.23.0 and pnpm 11.25.0, then passed lint, all six typecheck tasks, 72 unit tests, four production builds, and byte-for-byte OpenAPI and generated-client drift checks. The run used native Turbo and the existing LF attributes. Hosted GitHub Actions remains unverified.
- CI runs on Ubuntu with Node 24, the pinned pnpm version, and native Linux Turbo. It assumes runner access to the package and container registries and local PostgreSQL 16 and Redis 7 service ports. The Windows package-by-package fallback is only for local development.
- The hosted job uses the standard integration fixtures. Run the documented privacy HTTP command with MinIO to verify object lifecycle and hard-purge behavior with real storage. Check the hosted job on the first pull request that includes this branch.

## Browser verification follow-up

- Hosted pull-request CI, the live GitHub provider, hosted SMTP and rendered social cards still need verification in their respective environments.

## Remaining web API calls

The generated-client migration is in `23f5e59`. It includes browser auth, profile and project editing, applications, contact actions, and privacy forms.

- Browser helpers still using dynamic paths include recruiter onboarding, opening management, admin and moderation, notification preferences and read receipts, safety reports, GitHub settings and callback, discovery and skill search.
- Server reads still using direct fetch include `account-api.ts`, `auth-server.ts`, public policies and profiles, the profile editor loader, discovery and ranking pages, the recruiter application page and the student opening response helper. The three same-origin proxy handlers stream upstream responses and forward cookies or selected headers. Project image PUTs use signed object-storage URLs.
- Extend the browser payload guard beyond OTP sign-in to the full set of forms. Document schema timestamp and composite-key exceptions before proposing any migration.

## Dependency and deployment follow-up

- Moderate. `cron-parser@4.9.0` remains in both `apps/api > bullmq` and `apps/worker > bullmq` under GHSA-r9w7-75q6-r884. The first patched version is 5.10.1. BullMQ 5.81.6 pins 4.9.0. Scoutly's schedulers in `apps/worker/src/main.ts` use configured numeric intervals, and Scoutly accepts no untrusted cron expressions. Reassess when upgrading BullMQ. Verify scheduling, expiry, retries, and outbox delivery before adopting a version with patched cron-parser. [Advisory](https://github.com/advisories/GHSA-r9w7-75q6-r884)
- Deployment. `infra/minio/Dockerfile` builds local storage. There are no production image definitions for the API, worker, or web. The Prisma CLI is a dev dependency and an optional Prisma Client peer resolved in the workspace lockfile, so inspect final artifacts to confirm that production pruning excludes the CLI and `mysql2`. Generate the client in the build stage. Run `prisma migrate deploy` as a separate release job with a migration credential. Ship compiled application and generated-client artifacts with only required runtime dependencies. Verify the final image contents and smoke-test the API and worker with the restricted PostgreSQL role.
