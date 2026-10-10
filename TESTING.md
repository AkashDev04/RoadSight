# RoadSight Module 02 test checklist

## Module 01 regression checks

- [ ] `docker compose ps -a` shows database, Redis, API, ML service and web containers running/healthy as applicable.
- [ ] `http://localhost:5173` opens.
- [ ] `http://localhost:4000/api/v1/health/live` returns `status: alive`.
- [ ] `http://localhost:4000/api/v1/health/ready` returns dependency status (ML mode remains `scaffold_only` until Module 03).
- [ ] `http://localhost:8000/health/live` returns liveness.
- [ ] GPS diagnostic asks before accessing the browser's location and does not submit coordinates.

## Module 02 automated smoke checks

Run the admin bootstrap command once, then `.\scripts\verify-module-02.ps1` from project root. The script asserts:

- [ ] Admin login issues an access token and refresh cookie.
- [ ] `GET /api/v1/auth/me` requires a valid bearer token.
- [ ] Public citizen signup works and cannot request an authority/admin role.
- [ ] An unauthenticated admin API call is denied.
- [ ] Platform admin can create municipality organizations and provision an authority into a municipality.
- [ ] Authority can list members of its own organization.
- [ ] Authority receives 403 when attempting to access a different organization.
- [ ] Citizen receives 403 on the organization-members endpoint.
- [ ] Refresh rotates the cookie; the newly rotated token works.
- [ ] Logout clears/revokes the presented refresh token; attempting refresh afterward returns 401.

## Review manually

- [ ] `app_users.password_hash` stores a bcrypt hash, not the password.
- [ ] `refresh_sessions.token_hash` stores a SHA-256 digest; the raw refresh token is not stored.
- [ ] Public signup always creates `citizen`; it ignores any submitted role field.
- [ ] Existing `.env` is preserved and contains a generated `JWT_ACCESS_SECRET`.
- [ ] No command deletes or recreates the `postgres_data` volume.

## Operational caveat

The authoring/build environment does not provide Docker, and dependency installation was not available for completing the end-to-end Compose run during package assembly. The smoke script is intended to be run against the local Windows/Docker environment and is not a claim that the full stack passed here.
