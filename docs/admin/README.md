# Platform admin console (Phase 6)

Admin > Operations has four sections (platform_admin only; every endpoint enforces the role on the server).

- **Overview**: database / Redis / ML health from `/api/v1/health/ready`; detection-model facts from the ML service (checkpoint name and SHA-256, device, torch / ultralytics / YOLOv12 commit, input colour order); counts (active and deactivated users, organizations, incidents, sightings in 24 h, sightings without location, overdue work orders); breakdowns by role and status; a button for the overdue-work scan. No accuracy numbers are shown: none have been measured.
- **People**: search and role filter, pagination. Status is the real `is_active` column. Edit role, organization and active flag; create accounts.
- **Organizations**: list and create (municipality or contractor).
- **Audit log**: newest first, filter by record type, load older, view event details.

## Safety rules (unit-tested in `user-admin-policy.test.ts`)
- Platform admins cannot be granted or edited here; no self role-change or self-deactivation; the last active admin cannot be deactivated.
- Citizen accounts have no organization; authority needs an active municipality; contractor needs an active contractor organization.
- Every change is audited (`user.updated`, with before/after) and revokes the person's refresh sessions. Deactivation also blocks existing access tokens immediately because the API checks `is_active` on each request.

## Not built (stated honestly)
- Failed-jobs list: there is no background job queue in the platform, so there is nothing to list. Add it when a queue exists.
- Organization deactivation and renaming, password reset by admin, MFA.
- Not run against a live database in this environment.

## New endpoints
`GET /api/v1/admin/system`, `GET /api/v1/admin/people`, `PATCH /api/v1/admin/users/:id`, `GET /api/v1/admin/audit`.
