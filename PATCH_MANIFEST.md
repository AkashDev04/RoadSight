# RoadSight Module 05 overlay manifest

Copy the **contents** of `roadsight-module-05-overlay` into the existing `D:\RoadSight` project root. This is an additive patch/overlay, not a separate app.

## New files

- `services/api/migrations/004_canonical_incident_matching.sql` — adds sighting match disposition/details and matching metadata on canonical incidents; safely expands severity to include `unknown` for new automatic candidates.
- `services/api/src/domain/incident-matching.ts` — deterministic, conservative scoring and ambiguity policy independent of database code.
- `services/api/src/domain/match-persisted-sighting.ts` — PostGIS-backed candidate lookup and transactional match/create-candidate path.
- `services/api/src/routes/incidents.ts` — authenticated canonical incident list/detail endpoints and platform-admin reconciliation for existing unmatched sightings.
- `services/api/tests/incident-matching.test.ts` — unit tests for unknown location, no detections, exact hashes, spatial/time/class overlap, stale evidence and ambiguity.
- `apps/web/src/components/IncidentBoardPanel.tsx` — authenticated canonical candidate list.
- `scripts/verify-module-05.ps1` — health/auth/migration/database-column smoke checks.
- `scripts/update-module-05-meta.ps1` — narrow, backed-up Module 05 metadata edits inside the existing API index without replacing its user-specific fixes.

## Replaced files

- `services/api/src/routes/sightings.ts` — invokes matching within the existing sighting/evidence transaction, registers the incident routes without overwriting `index.ts`, returns match disposition and canonical incident ID, and expands sighting list/detail fields.
- `apps/web/src/App.tsx` — adds the incident board, updates module/roadmap copy and preserves auth/detection/history components.
- `apps/web/src/components/SightingHistoryPanel.tsx` — shows match status and linked incident ID in the user's submitted-evidence history.
- `apps/web/src/styles.css` — adds Module 05 board and match-status styling.
- `README.md`, `TESTING.md`, `MODULES.md`, `CHANGELOG.md`.

## Explicitly preserved

- `services/ml-service/Dockerfile`, `services/ml-service/requirements.txt`, `services/ml-service/app/main.py`, `services/ml-service/app/inference.py`, `services/ml-service/models/best.pt`.
- `services/api/src/index.ts` — deliberately not replaced so the user’s corrected `ioredis` import and typed retry callback are preserved. Run the metadata script to update only the module strings/features.
- `services/api/package.json` and lock/dependency state — Module 05 adds no npm dependency.
- `.env`, YOLOv12 compatibility work, PostgreSQL data and the `postgres_data` Docker volume.
- Module 02 authentication/session code, Module 03 detection code, Module 04 location/provenance/evidence handling except the new matching call after a successful insert.

## Database behavior

- The existing checksummed migration runner applies `004_canonical_incident_matching.sql` once at API startup. Do not edit an already-applied migration; add a new numbered migration for later changes.
- Existing sightings keep their rows and `evidence_uri` values. Existing rows start with `match_status='unmatched'` and can be processed in batches by a platform admin using `POST /api/v1/incidents/reconcile-unmatched`.
- New sightings with positive detections and known coordinates are conservatively linked to an existing eligible incident or create a `candidate` incident with `severity='unknown'`. Sightings without coordinates remain unlinked; zero-detection results do not create incidents.
- Automatic matches do not change `review_status='pending'`, verify authenticity, set official severity or transition work orders.
- No database reset, volume removal or ML-container rebuild is required.

## Matching limitation

This version uses PostGIS distance, observation-time windows, detector-class overlap and exact byte-level SHA-256 matches. It **does not compute perceptual image hashes or embeddings**. Match scores are heuristic scores, not calibrated probabilities. Ambiguous top candidates remain unlinked with `match_status='needs_review'` rather than being silently merged.
