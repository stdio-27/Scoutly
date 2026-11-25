# AGENTS.md

## Product
Scoutly is a multi-tenant platform where college students showcase proof of work and recruiters or startup founders post openings with requirements. Students reach out by attaching proof; there are no resumes. It starts with one college (NIT Silchar) but every design choice must support many colleges (tenants). It is NOT a job board: no resume uploads, no ATS pipelines, no social feed, no mass apply.

## Stack
- Monorepo: pnpm + Turborepo. apps/web (Next.js App Router, TypeScript, Tailwind, shadcn/ui), apps/api (NestJS, REST + OpenAPI), apps/worker (BullMQ, same codebase as the api modules), packages/shared (types, zod schemas, API client).
- PostgreSQL 16 with pgvector and pg_trgm, Prisma with raw SQL migrations for RLS. Redis + BullMQ. S3-compatible storage (MinIO locally, Cloudflare R2 in production). Email behind a MailService interface (Mailpit locally, Resend in production).

## Architecture rules
1. Modular monolith. Modules live in apps/api/src/modules: auth, profiles, discovery, openings, matching, applications, contacts, notifications, admin. A module owns its tables. Other modules call its exported service, never its tables.
2. Modules talk through typed in-process events (for example ContactRequestAccepted), not direct cross-module queries.
3. Multi-tenancy: shared database, college_id on every college-scoped table, enforced by Postgres row-level security. Each request runs in a transaction that sets app.user_id, app.role and app.college_id.
4. Roles: student, recruiter, college_admin, platform_admin. Students and college admins belong to one college. Recruiters belong to an organization and must be approved.
5. Slow or external work (imports, emails, matching recomputation, expiry) runs in BullMQ jobs that are idempotent and retried with backoff.
6. Product limits (open applications per student, minimum match to apply, response deadline, daily outreach caps, request expiry) live in one config module with env overrides. Never hardcode them.
7. Contact details stay hidden until both sides have agreed. Every profile view, contact request and state change is written to audit_logs.

## Conventions
- TypeScript strict. Validate every input with zod or class-validator. Validate env at boot.
- Every feature ships with tests: unit, API integration, and RLS tests for tenant data.
- Conventional commits, small PRs, no secrets in the repo, .env.example kept current.
- Update the OpenAPI spec and the README when behaviour changes.
- UI: Tailwind + shadcn/ui, responsive, accessible, loading and error states on every screen.

## Definition of done
Lint, typecheck and tests pass; migrations apply to a fresh database; the feature works end to end in the UI; no TODO is left without a note in docs/TODO.md.

## Do not
Add features outside the current prompt, change the stack, bypass RLS with a superuser connection in app code, store files in the database, or log personal data.
