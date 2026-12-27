# Scoutly project report

## 1. Executive Summary

Scoutly is a multi-tenant talent portal where students showcase project evidence and recruiters publish openings with explicit proof requirements. The first tenant is NIT Silchar.

The local MVP is tagged `mvp-p13a` at `091ad80`. The pre-pilot branch includes recruiter evidence projection (`5465fd5`), durable admin mail (`42b3617`), storage reconciliation (`f8270ff`), serial seed safety tests (`929c3ad`), student score pagination (`0fd63a5`), transaction query serialization (`171e6a6`), and generated web account requests (`23f5e59`). The repository supports a local demonstration. Production deployment, provider verification, and operational readiness remain open. A percentage would imply an agreed release checklist with weighted milestones. The readiness gates below give a measurable baseline.

## 2. Architecture & Tech Stack

| Area              | Implementation                                                                                                                                                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace         | Node 24, pnpm 11.25.0, TypeScript, Turborepo. See `package.json`, `pnpm-workspace.yaml`, and `turbo.json`.                                                                                     |
| Web               | Next.js App Router, React, Tailwind, server-rendered pages, and same-origin API proxies in `apps/web/src/app/api/`.                                                                            |
| API               | NestJS modular monolith in `apps/api/src/modules/`. Swagger publishes the API contract, and `packages/shared/src/generated/api.ts` supplies types to the shared client.                        |
| Database          | PostgreSQL 16, Prisma, pgvector, and pg_trgm. SQL migrations establish RLS. `DatabaseService.withRequestTransaction` validates the runtime identity and sets transaction-local tenant context. |
| Background jobs   | Redis and BullMQ. `apps/worker/src/main.ts` runs matching, GitHub import, expiry, outbox dispatch, and privacy cleanup.                                                                        |
| External services | S3-compatible upload storage, SMTP, GitHub OAuth and public repository APIs, optional Sentry. `compose.yaml` provides PostgreSQL, Redis, MinIO, and Mailpit for local work.                    |

## 3. Completed Features & Implementation Details

| Workflow                            | Evidence                                                                                                                                                                                                                                                                                      |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity and account administration | Email OTP, session refresh, age declaration, versioned policy acceptance, and role gates in `modules/auth/`. Recruiter onboarding, approvals, college administration, and suspensions in `modules/recruiters/` and `modules/admin/`.                                                          |
| Student portfolios                  | `/me/profile`, `/me/projects`, and `/profiles/{handle}` support editing, proof publication, and public visibility. `project-uploads.service.ts` and `project-storage.ts` handle signed upload tickets and image verification. `github-import.service.ts` manages verified repository imports. |
| Discovery and openings              | `/discovery/students` supports filtered cursor search. `/recruiter/openings` and `/openings` expose recruiter lifecycle and eligible briefs. `matching.service.ts` calculates versioned skill scores. Student openings use a short-lived score snapshot with a score and opening-ID cursor.   |
| Applications and contact            | `applications.service.ts` stores proof and tracks application state. `contact-workflow.service.ts` coordinates invites, consent, and application transitions. `contacts.service.ts` handles sharing and reveal. `notifications.service.ts` owns in-app notifications and email delivery.      |
| Privacy and safety                  | `modules/privacy/` provides account export, immediate access removal, and deferred purge. `modules/safety/` handles blocking, reporting, and moderation. Rate limits and operational logging live in `apps/api/src/security/`.                                                                |
| Local demo                          | `apps/api/scripts/seed.mjs` provides guarded seed and reset commands. `run-e2e.mjs` runs Playwright against local services. The journey inventory is in `docs/E2E.md`.                                                                                                                        |
| Recruiter evidence hardening        | `5465fd5` adds the database projection `scoutly_context.recruiter_application_evidence`. Four targeted tests passed covering access, masking, deletion, and blocking.                                                                                                                         |
| Admin mail durability               | `42b3617` adds `admin_mail_outbox` and worker dispatch. The targeted onboarding test verified that three committed notices were dispatched and replay did not send them again.                                                                                                                |
| Upload reconciliation               | `f8270ff` adds `pnpm storage:audit` with dry-run and guarded deletion. The targeted MinIO test verified age checks and preservation of referenced objects. See `docs/OPERATIONS.md`.                                                                                                          |

Module paths in the table are relative to `apps/api/src/` unless given in full.

## 4. Testing, Verification & Quality Status

The final Windows checks used local Compose services. The integration suite, benchmark, and final unit run used separate runs. The tagged MVP's earlier verification is separate from these results.

| Check                               | Current checkout                                                                                                                                     |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`                         | Passed.                                                                                                                                              |
| `pnpm typecheck --force`            | Six tasks passed.                                                                                                                                    |
| `pnpm test --force`                 | 72 passed in the final isolated Windows run and in each of three initial runs. One initial run overlapped a workspace build.                         |
| Integration and RLS with real MinIO | 58 passed in 217.4 seconds, including the demo seed, real MinIO, tenant isolation, and student ranking. The single skipped benchmark ran separately. |
| Isolated discovery benchmark        | 1 passed. Across 32 app-role HTTP samples after eight warm-ups, p50 was 96 ms, p95 was 240 ms, and maximum was 283 ms.                               |
| `pnpm build --force`                | Four workspace tasks passed.                                                                                                                         |
| Playwright                          | 12 passed in 4.4 minutes against the production build and a disposable local Compose database.                                                       |

All four seed safety cases run in a separate serial invocation with an explicit subprocess timeout. Their assertions are unchanged. The focused student pagination API/RLS checks passed, and Chromium traversed two pages on a freshly migrated database.

The earlier integration run emitted a `pg` overlap warning. A trace located overlapping Prisma relation loads in matching. The app-role adapter probe and the final integration, benchmark, and Chromium runs emitted no overlap warning after serialization. The expected reset refusal protects unmarked records. The earlier concurrent verification hit one health-test timeout and 12 integration failures. Both suites passed when rerun separately with their assertions intact.

`.github/workflows/ci.yml` configures Ubuntu pull-request checks for lint, typecheck, unit tests, integration/RLS, the isolated discovery benchmark, builds, OpenAPI drift, dependency audit, and secret scanning. Its dependent browser job runs Compose, Playwright, and the demo seed test. Local Debian Bookworm verification passed a frozen install with Node 24.23.0 and pnpm 11.25.0, lint, typecheck, 72 unit tests, four production builds, and byte-for-byte OpenAPI/client generation. Hosted execution and deployment remain unverified.

## 5. Remaining Finishing Tasks

| Priority                   | Task and action                                                                                                                                                                                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Critical                   | **Hosted deployment and smoke test.** Production packaging and deployment runbooks are outstanding. Use `compose.yaml`, `.env.example`, and `docs/OPERATIONS.md` as the configuration inventory, then verify a hosted migration and smoke run in the deployment phase.                                           |
| Critical                   | **Production data and recovery readiness.** Assign an owner for the policy notice, retention, and grievance inbox. Rehearse an isolated database and object-store restore with tested contact-key custody. See `apps/web/src/app/policies/page.tsx`, `docs/OPERATIONS.md`, and the README rotation instructions. |
| Critical                   | **Hosted qualification.** Confirm the configured workflow on a hosted pull request and verify live GitHub OAuth, SMTP, and object storage with staging accounts. See `.github/workflows/ci.yml` and `docs/E2E.md`.                                                                                               |
| Polish & hardening         | **Web request contract.** Extend the OTP payload guard to the other migrated forms and convert the remaining direct helpers listed in `docs/TODO.md`.                                                                                                                                                            |
| Polish & hardening         | **Operational checks.** Run `storage:audit` against the intended pilot database and bucket in dry-run mode. Benchmark discovery at 50,000 profiles and inventory timestamp and composite-key exceptions against the migrated schema.                                                                             |
| Optional / post-completion | **Maintainability.** Extend canonical skill aliases, refresh legacy GitHub evidence, automate contact-key rotation, and reduce cross-module database coupling. See `docs/TODO.md`.                                                                                                                               |

## 6. Risks, Technical Debt & Recommendations

- `AUTH_ORIGIN`, `AUTH_SECRET`, `CONTACT_ENCRYPTION_KEY`, `PRIVACY_GRIEVANCE_EMAIL`, and the runtime/deployment database split require deployment-specific values. Local service defaults in `.env.example` and `compose.yaml` are development settings.
- SMTP acceptance can precede the worker's delivery commit. A retry can resend with the same Message-ID. The SMTP `MailService` interface has no provider idempotency key.
- The authorization matrix and application evidence tests cover documented routes and representative roles. They do not establish privacy guarantees for hosted telemetry, storage credentials, or provider logs.
- Disclosure rules include free-text redaction. The recruiter projection excludes contact preference fields and tests recognizable email, phone, and contact-link examples. Arbitrary user-entered text can require moderation.
- The historical audit on `codex/status-audit` predates both the local MVP tag and these hardening commits. Use current test results and git refs for readiness decisions.
