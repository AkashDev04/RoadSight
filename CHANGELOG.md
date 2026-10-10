# RoadSight changelog

## Module 02 — Identity & permissions

- Added bcrypt password hashing and citizen-only public registration.
- Added login, protected current-user endpoint, access JWT validation, 15-minute access lifetime, and 30-day refresh-cookie sessions.
- Refresh tokens are randomly generated, stored as SHA-256 hashes, rotated on refresh, and revoked on logout.
- Added account active-state checks on authenticated requests, same-organization policy guard, and role-based endpoint guards.
- Added platform-admin bootstrap script, admin-only organization/user provisioning, pagination for admin user listing, and append-only-by-application audit writes.
- Added login/register rate limiting, explicit CORS credentials allowlist, origin checks for cookie session actions, Helmet headers, generic internal-error messages, and input validation.
- Added checksummed SQL migration runner and additive identity migration; existing database data/volumes are preserved.
- Added dashboard identity panel plus an end-to-end PowerShell verification script.

## Module 01 — Foundation

- React + TypeScript + Vite dashboard shell.
- Node.js + Express + TypeScript API gateway and Python + FastAPI ML-service scaffold.
- PostgreSQL + PostGIS + Redis via Docker Compose.
- Spatial domain tables and health checks.
- Explicit-consent browser GPS diagnostic.

## Known scope limits

- Real YOLO inference, media uploads, incident ingestion, map interface, duplicate matching, repair lifecycle, background notifications and production deployment are later modules.
- Docker is not available in the build environment used to assemble this package, so the full Compose stack cannot be runtime-tested here. Run the supplied Windows verification steps on your machine.
