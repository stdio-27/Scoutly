# Scoutly

Scoutly is a multi-tenant talent portal built around proof of work. The initial workspace contains a Next.js web app, a NestJS API, a BullMQ worker using the same NestJS application module, and a shared TypeScript package.

## Local setup

Use Node.js 24, pnpm 11.25.0, and Docker with Compose v2 or newer.

1. Run `pnpm install`.
2. Copy `.env.example` to `.env` to override local defaults. Keep `DATABASE_URL` and the S3 credentials in sync with the corresponding Compose settings.
3. Run `docker compose up -d`.
4. Run `pnpm dev`.

| Service              | Address                                       |
| -------------------- | --------------------------------------------- |
| Web and API status   | http://localhost:3000                         |
| API health           | http://localhost:3001/health                  |
| Swagger UI           | http://localhost:3001/docs                    |
| MinIO API / console  | http://localhost:9000 / http://localhost:9001 |
| Mailpit SMTP / inbox | localhost:1025 / http://localhost:8025        |
| PostgreSQL / Redis   | localhost:15432 / localhost:6380              |

Compose builds the pinned MinIO Community release from upstream source on the first run. PostgreSQL initializes the `vector` and `pg_trgm` extensions when its data volume is created. If you change `POSTGRES_HOST_PORT` or `REDIS_HOST_PORT`, update `DATABASE_URL` or `REDIS_URL` to match. The worker logs when its Redis connection is ready. The HTTP health endpoint reports API liveness. If you change `API_PORT`, set `API_BASE_URL` to the matching URL.

Stop the development processes with Ctrl+C and stop the infrastructure with `docker compose down`. Named volumes retain service data.

## Checks and OpenAPI

Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` from the workspace root. The pre-commit hook runs lint and formatting checks.

Run `pnpm generate:api` after editing API routes or response types. Commit the updated OpenAPI document and generated client types with the API changes. CI checks that generation leaves both files unchanged. The shared package exposes a typed fetch client and Zod response validation.
