# Pre-pilot hardening

## Summary

| Commit    | Change                                                                                                                                   |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `5465fd5` | Restrict the recruiter evidence projection at the database boundary, with blind-first masking and separate denial of raw snapshot reads. |
| `42b3617` | Deliver administrative email through the transactional outbox with retry, dead-letter handling, and a stable SMTP Message-ID.            |
| `f8270ff` | Reconcile S3-compatible objects and database references, with dry-run by default and guarded deletion.                                   |
| `929c3ad` | Run seed safety checks serially with a subprocess startup timeout and serialize concurrent Prisma generation.                            |
| `0fd63a5` | Rank student openings across pages using expiring, versioned score snapshots and an opening-ID tie-breaker.                              |
| `171e6a6` | Serialize overlapping Prisma statements on each transaction connection and keep the no-context RLS counts in one SQL statement.          |
| `23f5e59` | Adopt the generated browser client for account forms and validate captured OTP request bodies against OpenAPI.                           |
| `a7bb284` | Record native Linux verification with the pinned toolchain.                                                                              |
| `ca28c22` | Update project progress, remaining tasks, and recorded decisions with verified Windows and Linux results.                                |

## Risks

- Student pagination freezes scores for a short traversal and rechecks current visibility on each page. Changes to eligibility or visibility can shorten later pages. Reloading the first page refreshes scores and membership.
- Same-origin web API proxies handle authentication cookies and preserve Origin checks. The browser contract test covers the OTP request and verification bodies. The remaining dynamic calls are listed in `docs/TODO.md`.
- If SMTP accepts a message before the worker commits delivery, the retry can resend with the same Message-ID. Provider-level idempotency is outside the current SMTP interface.
- Run the storage audit in dry-run mode before considering deletion. Review the operations guide and never use a pilot bucket as a test fixture.

## Approved earlier assertion change

In `apps/api/integration/privacy-cases.mjs`, the pre-deletion expectation moved from `expect((await snapshots()).proofs).toHaveLength(1)` to `expect(await visibleProof()).toHaveLength(1)`. The post-deletion expectation moved from `expect(await snapshots()).toEqual({ details: [], proofs: [] })` to `expect(await visibleProof()).toHaveLength(0)`. Both counts now come from the recruiter HTTP endpoint. An additional app-role test requires zero raw snapshot rows before and after deletion.

## Verification

- Three consecutive full unit runs each passed 72 tests. One overlapped a workspace build. The final isolated Windows unit run passed 72 tests. A final parallel run also passed all 72 unit tests and all four production builds.
- Two focused API/RLS tests passed for pagination and tenant isolation. A fresh Chromium fixture database applied all 24 migrations, and both two-page ranking and the OTP request contract passed.
- Windows production builds passed all four workspace tasks. Full Chromium passed all 12 tests without a pg overlap warning.
- Linux Node 24.23.0 and pnpm 11.25.0 passed a frozen install, lint, typecheck, 72 unit tests, four builds, and byte-for-byte API contract regeneration.
- The isolated discovery benchmark passed at 240 ms p95, with p50 of 96 ms and maximum of 283 ms across 32 HTTP requests after eight warm-ups. The 500 ms assertion is unchanged.
- All 58 integration and RLS tests passed, including the demo seed, real MinIO, and student pagination. The discovery benchmark was excluded and run separately. The final integration log had no pg overlap warning.

## Reviewer checklist

- [ ] Confirm recruiter evidence and raw-snapshot tests exercise the restricted app role.
- [ ] Confirm the fresh database test, cursor restart behavior, and two-page Chromium fixture.
- [ ] Check admin mail recovery, replay, and SMTP acknowledgement caveat.
- [ ] Review dry-run storage output before using deletion against operational data.
- [ ] Check Linux CI, the isolated p95 benchmark, and the latest full verification results before approving deployment.
