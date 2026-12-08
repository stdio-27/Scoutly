# Browser tests

## Run locally

Use Node 24, the repository's pinned pnpm, and Docker Compose with the default local Scoutly credentials and ports. The test runner builds the workspace packages directly and starts Next.js, the Nest API, and the BullMQ worker.

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait
pnpm exec playwright install chromium
pnpm e2e
```

The run creates and migrates a disposable database and gives the worker its own queue. The API and worker use the restricted PostgreSQL role. Test addresses are unique, OTPs and notifications go to Mailpit, and a loopback GitHub server supplies synthetic repositories. The runner uses web port 3310 and API port 3311. Keep those ports free and run one suite at a time on a machine. Use a local development environment with local-only service credentials. [Mailpit REST API](https://mailpit.axllent.org/docs/api-v1/)

- Use `pnpm e2e --headed` for a visible Chromium window.
- Scope a run with `pnpm e2e --project=mobile` or `pnpm e2e --grep J8`.
- To reuse current builds while changing tests, set `SCOUTLY_E2E_SKIP_BUILD=1` in the shell running the command. Leave it unset after changing app source.
- Open the HTML report with `pnpm exec playwright show-report`. Failure traces and screenshots are in `test-results/`. Open a trace with `pnpm exec playwright show-trace path/to/trace.zip`.
- If startup fails, check `docker compose ps` and `docker compose logs`. For email checks, search the synthetic recipient in local Mailpit on port 8025.

## Journeys

| Journey | Coverage                                                                                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Smoke   | API health and OpenAPI, web health, anonymous session denial, and browser OTP through Mailpit.                                                   |
| J1      | College OTP, department confirmation, live preview, draft exclusion, proof publication, EXIF removal and hidden profile 404. Desktop and mobile. |
| J2      | Verified GitHub connection, worker import, excluded forks and archives, skill confirmation, publication and preserved edits on retry.            |
| J3      | Company account pending state, approved access on the existing session and free-mail signup denial.                                              |
| J4      | Skill, year and department filters, cursor pagination, profile detail, and hidden and blocked profile exclusion. Desktop and mobile.             |
| J5      | Opening brief wizard and dashboard, invalid publication, explicit zero pay, publish, pause and close.                                            |
| J6      | Score ordering, Proven, Claimed and Gap, evidence links, cohort exclusion and incomplete-profile feedback.                                       |
| J7      | Proof-sharing consent and history, blind masking and shortlist, coverage, open cap and withdrawal.                                               |
| J8      | Invitation and bell deduplication, privacy-safe mail, explicit mutual agreement, reveal and the same denial before consent and after revocation. |
| J9      | Generic response after blocking, report moderation and recruiter-side visibility after account deletion.                                         |

## Audit traceability

Audit IDs come from `docs/PROJECT_STATUS.md` on `codex/status-audit`.

| Audit item                              | Evidence                                                                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1.1 Workspace and packages              | Step 0 validated the workspace build. The browser runner builds shared, API, worker and web packages together.                                         |
| 1.5 Pull request CI                     | The workflow declares a separate Ubuntu E2E job that depends on the existing checks. Hosted execution awaits a pull request.                           |
| 1.6 Health, Swagger and web health      | Smoke checks the health API, the OpenAPI health operation and the operational indicator on the homepage.                                               |
| 3.6 Login and verify pages              | Smoke and J1 exercise both forms with the delivered code and current policy acceptance.                                                                |
| 3.7 MailService                         | Smoke and J1 verify real SMTP with Mailpit. J8 checks a notification email. Hosted mail delivery stays unverified.                                     |
| 4.3 Public profile and metadata         | J1 verifies the page title, published proof and hidden profile 404. Social-card rendering remains unverified.                                          |
| 4.4 Profile editor and preview          | J1 verifies profile editing, the live preview and published proof.                                                                                     |
| 5.4 GitHub connect, progress and review | J2 verifies OAuth with the loopback provider, worker completion and draft review.                                                                      |
| 6.3 Recruiter banner                    | J3 verifies the pending banner and approved discovery link.                                                                                            |
| 7.4 Search and detail screens           | J4 verifies both screens on desktop and mobile.                                                                                                        |
| 8.4 Brief form, detail and dashboard    | J5 verifies the wizard and dashboard. J6 verifies the student detail.                                                                                  |
| 9.6 Match list and evidence             | J6 verifies ordering within the loaded page and evidence detail. See TODO for ordering across pages.                                                   |
| 10.5 Student application history        | J7 verifies the withdrawn application and its note in My applications.                                                                                 |
| 11.5 Audit and organization activity    | J7 checks that organization activity hides the masked applicant. J9 verifies organization counts derived from real profile views and contact activity. |
