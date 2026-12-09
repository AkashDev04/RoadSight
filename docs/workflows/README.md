# Authority and contractor workspaces (Phase 5)

## New screens
- **Authority > Incidents**: queue (Needs review / In progress / All, search, map), per-incident evidence review: original image or video with detector boxes, location provenance (live-camera GPS validated by the server, EXIF, manual pin, unknown), AI candidate count and confidence, duplicate-match status and reason, official severity, verify / need more evidence / reject, assign contractor with priority and due date, audit history.
- **Authority > Work orders**: verify submitted repairs or request rework (notes required), cancel before active repair, reopen a resolved incident with a reason. Repair photos are shown inline.
- **Contractor > My jobs**: only the organization's assignments. Accept, start, upload repair photos, submit repair (needs a photo and 20+ characters of notes), see rework notes. No verify control; the server also rejects it.
- **Inbox** for every role.

## Backend additions
- `GET /api/v1/incidents/:id/sightings` and `GET /api/v1/incidents/:id/sightings/:sightingId/evidence` (authority in scope, platform admin). Reporter identity is not returned. Evidence paths are validated and confined to the evidence root.
- Detector boxes (max 20, input-pixel coordinates) are now stored in the signed detection summary of **new** sightings. Sightings saved before this change have counts but no boxes, so they show the image without overlays.

## Verified here
API tests (54), web logic tests (8), both typechecks, web build. Not verified: behaviour against a live Postgres, real evidence files, or a browser session.

## Known issues to decide
- Existing rule kept: an authority can view incidents whose `authority_organization_id` is empty (not yet assigned to a municipality). If that is not wanted, restrict it in `incidents.ts` and `incident-evidence.ts`.
- Evidence views are not written to the audit log yet.
- Authority and admin tab bars on phones carry 5 to 6 items; desktop is the primary surface for those roles.
