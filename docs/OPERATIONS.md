# Scoutly operations

## Audit project uploads

Point `DATABASE_ADMIN_URL` at the maintenance connection for the database that owns the configured `S3_BUCKET`. Use a credential that can see every upload reference. Use a read-only bucket credential for the initial `pnpm storage:audit` run. The report lists unreferenced objects, missing finalized media, and pending tickets whose uploads have not arrived.

Confirm the database and bucket pairing before enabling removal. Run `pnpm storage:audit --delete --confirm-delete --min-age-hours=24` with a delete-capable bucket credential during a maintenance window. The command locks the reference tables during its final database check, skips keys outside the managed upload namespaces, and conditionally deletes only objects older than the supplied minimum. Ownership manifest entries protect both possible upload keys, even when their original project is gone. The JSON output contains object identifiers and should be kept private.

## Backup and recovery coverage

Use an encrypted PostgreSQL backup and a matching private object-storage snapshot or manifest. Record the release commit, database and extension versions, snapshot timestamps, and the custodian of the encryption keys. Keep database archives, object archives, and key material under separate access controls. Schedule backups and isolated restore drills against the service's recovery objectives.

- **PostgreSQL** holds tenant records, consent and audit history, object ownership, pending purges, and the contact notification outbox. Keep a physical backup with point-in-time recovery where supported. For a logical backup, use a dedicated restricted backup credential with permission to capture the complete database. Record the vetted role definitions and grants separately, including the nonlogin roles that own security-definer functions. Keep the production runtime credential separate.
- **Object storage** holds private MinIO or R2 uploads under `pending/` and `project-images/`. Store object keys and checksums in the backup manifest. Coordinate snapshots during a write and worker pause when possible. Test that a published project's referenced image can be restored and accessed by an authorized account.
- **Secrets** include the current and retained contact encryption keys plus their IDs. Follow the contact key rotation and restore procedure. A database backup alone cannot recover encrypted contact details. [Contact encryption key backup and rotation](../README.md#contact-encryption-key-backup-and-rotation)
- **Redis** is a separate failure domain. Treat old auth and rate-limit state as unsafe to bring back online. Record outstanding jobs and reconcile work that cannot be reconstructed from PostgreSQL before enabling normal processing.

For a logical database export, configure the `scoutly-backup` libpq service and supply its credential through the protected password-file mechanism. Save the archive to an encrypted restricted location. Verify the archive can be read and record a checksum. [PostgreSQL connection service files](https://www.postgresql.org/docs/16/libpq-pgservice.html)

```sh
pg_dump --dbname='service=scoutly-backup' --format=custom --file=scoutly.dump
pg_restore --list scoutly.dump
```

## Isolated restore drill

1. Create a separate network, database, private bucket and Redis instance. Use synthetic accounts when possible. Disable public ingress, outbound email, GitHub jobs and Sentry egress before starting any application process.
2. Verify the backup manifest and provenance. Provision PostgreSQL 16 with the required extensions and the approved Scoutly roles. Restore to a new empty database using the restore credential. Preserve ownership and grants so RLS and security-definer functions behave the way the migrations expect. PostgreSQL archives can contain executable SQL. Restore only a trusted archive in the isolated environment. [PostgreSQL restore](https://www.postgresql.org/docs/16/app-pgrestore.html)
3. Restore approved upload objects into the private recovery bucket and verify keys and checksums against the manifest. Put the restored contact keyring in the secret manager. Start with empty Redis to invalidate old authentication sessions and OTPs. Hold the worker until recovering jobs and scheduled purges has been reviewed.
4. Reconcile deletion requests and completed purges since the snapshot, using the latest available deletion ledger and audit history. Keep restored records and files isolated until previously deleted accounts and assets cannot become reachable again.
5. Start the API with the restricted `scoutly_app` connection and verify it has neither superuser privileges nor an RLS bypass. Run the matching release's migrations if the recovery plan requires a later schema. Check login through a local mail sink, tenant separation, private downloads, project uploads, contact consent and export. The `/health` response checks API liveness. Test PostgreSQL, Redis, storage and worker progress separately.
6. Start the isolated worker and confirm it rebuilds matching work, resumes deadline and contact sweeps, and dispatches durable outbox entries without double in-app notices. Reconcile administrative mail and GitHub jobs separately if they were in flight. Check that a due synthetic `privacy.sweep` removes tracked files before deleting the account. Keep egress closed through the drill.
7. Record the recovery time, last recoverable write, checks run and failures. For a real recovery, approve the cutover only after the reconciliation and tenant checks pass.

```sh
pg_restore --dbname='service=scoutly-restore' --single-transaction --exit-on-error scoutly.dump
```

## Incident basics

1. Record the time in UTC, the affected release and service, and a generated `X-Request-Id` when available. Use the API or worker JSON records and allowlisted Sentry events to correlate errors. Keep credentials, request contents, personal data and production exports out of incident tickets. Use controlled access for the PostgreSQL audit trail. [Sentry envelope format](https://develop.sentry.dev/sdk/foundations/envelopes/)
2. Contain the affected path. Restrict ingress or pause the worker as appropriate. Keep audit records intact. Suspend an affected user through the admin controls and restrict privileges or rotate trusted credentials if they were exposed. Preserve older data-encryption keys needed for restores or re-encryption.
3. Identify the earliest affected event and check scope across tenants. Preserve relevant evidence with its timestamps and custody. If the concern involves logs, temporarily disable external telemetry and review infrastructure log settings too. Production SQL and proxy logs can expose values even when app logs are allowlisted. Avoid request bodies, full URLs and bind parameters in those logs, and review access and retention. [PostgreSQL logging settings](https://www.postgresql.org/docs/16/runtime-config-logging.html)
4. Verify the fix in isolation. Check login and session invalidation, tenant boundaries, the closing status of affected jobs, and access to public and private objects before re-enabling traffic. Escalate suspected data exposure to the operator responsible for security and privacy.
5. Record what happened, what was contained, what was verified, follow-up ownership, and when normal operation resumed.

Monitor API errors, worker job failures, unprocessed outbox events and dead letters, overdue account deletions, storage errors, and the age of the last verified backup. Use only opaque event IDs when correlating failed work outside restricted admin systems.
