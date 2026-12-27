# Follow-up

- Skill aliases currently cover a small curated set. Normalized skill slugs handle differences in case, spacing, and Unicode compatibility forms. Other synonyms, abbreviations, spelling variants, visually similar characters, and punctuation variants can still create separate skill IDs. Review and migrate duplicate IDs before adding broad alias coverage. Confirm that similarly named skills are actually equivalent before merging them.
- Earlier GitHub imports stored one mixed list of languages and topics. Backfill detected languages through a verified import refresh if needed. Existing published projects can already provide evidence through explicit skill links.

## Discovery benchmark

- Remeasure text search and filter queries with 50,000 seeded profiles before onboarding more colleges. The text match operators are non-leakproof, and the measured RLS plans leave both text GIN indexes unused.

The local Windows/Docker benchmark recorded an earlier single-request maximum of 1,042 ms on unchanged `main`. In the later isolated comparison, each run seeded 5,000 profiles, ran `ANALYZE`, warmed up with eight requests, and timed 32 requests across four search variants. The previous policy measured 224 ms p50, 304 ms p95, and 424 ms maximum. Resolving the request role once per statement measured 102 ms p50, 168 ms p95, and 246 ms maximum. During the full integration run, p95 was 451 ms and one sample took 593 ms. The assertion uses p95 to account for variation between individual HTTP samples and keeps the 500 ms target.

With `scoutly_app` and RLS active, the same SQL used the college/filter B-tree and hit 253–255 cached shared buffers per plan. SQL execution for exact text, typo text, filtered text, and the no-text filter measured 192, 199, 156, and 126 ms before the change and 82, 165, 75, and 42 ms afterward. The no-text profile heap scan fell from about 112 ms to 10 ms across three loops. Text predicates still run as filters under RLS. PostgreSQL marks both match operators as non-leakproof, so these plans leave the existing full-text and trigram GIN indexes unused. [PostgreSQL 16 row security policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html)

## Repository review before Prompt 11

- Move the college directory query in `discovery.service.ts` behind the service that owns colleges. Replace the cross-module auth-account and GitHub-connection joins in `profiles.service.ts` with owner-provided evidence projections. The current SQL triggers for discovery, matching, and application invalidation couple multiple modules at the database layer. Preserve transaction atomicity when introducing typed events.
- Centralize audit writes behind a shared audited command or service where callers currently write `audit_logs` directly. Keep database-enforced application transition audits atomic and add recovery tests for failures between administrative writes and Redis mail enqueue.
- Narrow Prompt 10 snapshot reads with a dedicated recruiter projection before giving a new consumer database access. RLS scopes full snapshot rows to the owning student and the authorized recruiter, with a shortlist gate for blind-first submissions. The HTTP response additionally suppresses blind-first summaries and links. Direct app-role tests cover ownership and the pre-shortlist gate, and the HTTP tests cover the narrower post-shortlist response.
- Review fixed product rules for deployment overrides, including OTP expiry and attempts, the one-to-three application-proof contract, and hard-coded admin and skill suggestion result caps. Add paging tests for admin lists when they can exceed their current caps. Keep fixed input shapes separate from runtime quotas.

## Contact and notification follow-up

- Extend typed transactional events to the remaining administrative mail, discovery, matching, profile, and project changes as their ownership boundaries are addressed. Contact and application invite transitions that must agree at commit should keep their shared transaction.
- Automate re-encryption and verification with an auditable, resumable contact-key rotation command. Key IDs and retired-key reads are supported. Until there is a command, follow the backup, restore test, and key retirement steps in the README.
- SMTP can accept an email before a worker loses its database connection. Retries keep the same Message-ID and deduplicate after the delivery state commits. Evaluate provider-side idempotency when moving notification delivery to a provider that supports it.

## Account privacy follow-up

- Inventory historical storage objects whose projects and upload tickets were deleted before the ownership manifest existed. Reconcile inaccessible objects without guessing which account owned them.

## Linux CI assumptions

- CI runs on Ubuntu with Node 24, the pinned pnpm version, and native Linux Turbo. It assumes runner access to the package and container registries and local PostgreSQL 16 and Redis 7 service ports. The Windows package-by-package fallback is only for local development.
- The hosted job uses the standard integration fixtures. Run the documented privacy HTTP command with MinIO to verify object lifecycle and hard-purge behavior with real storage. Check the hosted job on the first pull request that includes this branch.

## Browser verification follow-up

- Hosted pull-request CI, the live GitHub provider, hosted SMTP and rendered social cards still need verification in their respective environments.
- A local Debian Bookworm container passed a frozen install with Node 24.23.0 and pnpm 11.25.0, then passed lint, all six typecheck tasks, 72 unit tests, four production builds, and byte-for-byte OpenAPI and generated-client drift checks. The run used native Turbo and the existing LF attributes. Hosted GitHub Actions remains unverified.

- Medium. Student opening matches are score-sorted within each page. The API selects the page by opening creation time before ranking its results, so a higher-scoring opening can appear on a later page. Design a score-aware cursor and a common list projection before changing pagination. Keep the eligibility and score-version checks.
