# Module 02 overlay manifest

## Copy into the existing `D:\RoadSight` root

Extract this ZIP into your current project root and allow same-path files from the patch to overwrite. Do not extract into a new project subfolder.

### New files

- `services/api/migrations/002_identity.sql` — additive schema migration.
- `services/api/src/migrations.ts` — checksummed migration runner.
- `services/api/src/auth/security.ts` — password/token helpers and audit writer.
- `services/api/src/auth/middleware.ts` — JWT authentication, role guard and organization-scope guard.
- `services/api/src/routes/auth.ts` — authentication and identity administration routes.
- `services/api/scripts/create-admin.ts` — one-time platform-admin bootstrap.
- `apps/web/src/components/AuthPanel.tsx` — citizen registration/sign-in panel.
- `scripts/verify-module-02.ps1` — end-to-end smoke checks for Windows PowerShell.

### Replaced files

- `.env.example`
- `docker-compose.yml`
- `README.md`, `MODULES.md`, `CHANGELOG.md`, `TESTING.md`
- `services/api/package.json`, `services/api/tsconfig.json`, `services/api/Dockerfile`, `services/api/src/index.ts`
- `apps/web/src/App.tsx`, `apps/web/src/styles.css`

## Preserve these files/data

- Do **not** replace your real `.env` with `.env.example`; merge only `JWT_ACCESS_SECRET` and `REFRESH_COOKIE_SECURE` if missing.
- Do **not** delete `postgres_data`; the migration is additive.
- Keep any local model checkpoints under `services/ml-service/models` for future modules.
- If you have made your own changes in a file listed as replaced, back it up or merge carefully before overwriting.

## Database behaviour

At API startup, the runner creates `schema_migrations`, then executes `services/api/migrations/002_identity.sql` once. It records a SHA-256 checksum. If an applied migration file is later modified, the API stops startup rather than silently rerunning it; add a new numbered migration for future schema changes.
