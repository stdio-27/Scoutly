# Prompt 12 plan

Implement and verify each numbered item independently on `codex/privacy-hardening`. Preserve existing privacy and audit assertions. Record decisions that affect existing behavior in `docs/DECISIONS.md`.

1. Update the Auth config, service, endpoints, sign-in and account flows, and generated API contract. Reuse the consent records table with configured terms and privacy versions. Test version bumps, independent records, and repeated acceptance. Risk is gating access without trapping the user in the consent flow.
2. Add a Privacy module, account settings UI, and a worker handler for export and deletion. Add tenant-scoped deletion deadlines and durable object cleanup records as needed. Use existing domain services and restricted database operations. Test export contents, immediate unavailability, and idempotent database and object cleanup. Risks include outstanding sessions, shared records, and object storage failures.
3. Add a Safety module and authorized moderation routes and UI. Add tenant-scoped blocks and reports with actor and target constraints. Test blocked recruiter access across discovery, applications, saved students and contacts, and test report visibility. Risk is disclosing a blocked or masked identity through a secondary path.
4. Extend the Auth and HTTP infrastructure with Redis route classes, security headers, explicit CORS, origin checks for cookie mutations, and validation. Reuse image decoding and metadata stripping. Test origin, throttling and upload boundaries. Risk is breaking session renewal or the existing proof upload flow.
5. Add optional Sentry and structured request logging in API and worker startup. Correlate requests with generated IDs and send only allowlisted operational fields. Test log and event redaction. Risk is third-party capture of request, exception or user data.
6. Write `docs/OPERATIONS.md` for backups, isolated restore verification, incident response and operational checks.

Verify that contact reveal after revoked consent and reveal without consent produce the same denial. At each checkpoint, run the relevant tests, regenerate the API contract when it changes, and commit. Finish with the full suite and build.
