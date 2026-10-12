# Module 04 overlay manifest

Copy the **contents** of this folder into the existing `D:\RoadSight` project root. This is a patch/overlay, not a standalone app. Read this file before accepting file replacement prompts.

## New files

- `services/api/src/routes/sightings.ts` — authenticated sighting save/history/detail endpoints, signed-receipt and SHA-256 validation, local evidence persistence, allowlisted EXIF extraction and audit event.
- `services/api/src/domain/sighting-location.ts` — explicit location-selection policy and coordinate/time validation.
- `services/api/migrations/003_sighting_evidence.sql` — additive sightings metadata/provenance columns and indexes; permits an explicitly unknown location without fabricated coordinates.
- `services/api/tests/sighting-location.test.ts` — unit tests for location selection, bad coordinates, stale/missing timestamps, and no silent fallback.
- `apps/web/src/components/SightingCapturePanel.tsx` — opt-in location selection and save flow for the exact media just analyzed.
- `apps/web/src/components/SightingHistoryPanel.tsx` — saved sightings/history UI.
- `scripts/verify-module-04.ps1` — API, auth boundary, migration and metadata checks.
- `scripts/verify-yolov12-container.ps1` — inspect the currently running ML container and optionally run direct inference on a user-supplied image and short video.
- `data/evidence/README.md` — local evidence storage notes.

## Replaced files

- `services/api/src/routes/detections.ts` — keeps the existing authenticated/rate-limited image/video proxy and adds a 30-minute signed receipt to successful detection responses; binds receipt to media hash and account.
- `services/api/src/index.ts` — registers the new routes, advertises Module 04 and returns expected location-input errors without converting them into generic HTTP 500 errors.
- `services/api/package.json` — adds `exifr` and a Node test-runner script.
- `services/api/Dockerfile` — copies the location unit tests into the existing API image.
- `docker-compose.yml` — adds the local evidence bind mount and storage-path setting for the API; retains existing database/Redis/ML ports and service topology.
- `apps/web/src/components/DetectionPanel.tsx` — exposes the save form beneath completed results without replacing image/video detection behavior.
- `apps/web/src/App.tsx` — adds saved-sighting history below the detection panel.
- `apps/web/src/styles.css` — adds Module 04 styling while preserving existing Module 03 styles.
- `.env.example`, `.gitignore`, `README.md`, `MODULES.md`, `TESTING.md`, `CHANGELOG.md`.

## Explicitly preserved

- **Not included and not replaced:** `services/ml-service/Dockerfile`, `services/ml-service/requirements.txt`, `services/ml-service/app/main.py`, `services/ml-service/app/inference.py`, `services/ml-service/models/best.pt`.
- Keep the local YOLOv12 compatibility edits you described. Do not reapply an older Module 03 archive after this overlay.
- Keep `.env` (including `JWT_ACCESS_SECRET`, DB settings and your chosen YOLO settings) and the existing PostgreSQL volume.
- No `docker compose down -v`, database reset, or model-weight modification is required.

## Database behavior

The existing migration runner applies `003_sighting_evidence.sql` once and checks its checksum. Do not edit this migration after it has been applied; future schema changes should use a new numbered migration. Existing sightings remain in place. New rows still use `incident_id = NULL` and `review_status = 'pending'`; Module 04 does not perform Module 05 duplicate matching.
