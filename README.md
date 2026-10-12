# RoadSight Module 05 — Duplicate Matching & Canonical Incidents

This is an **overlay upgrade** for the existing `D:\RoadSight` project. It is not a standalone application. It extends the passing Module 03 detection + Module 04 location/evidence workflow and deliberately avoids the YOLOv12 runtime files.

## Before merge — preserve the local fixes

You reported that Module 03/04 basic verification, API tests and typechecking pass, and that you fixed an `ioredis` import/type issue and corrected Module 04's database-backed migration verification. This overlay deliberately does **not** replace `services/api/src/index.ts`, `services/api/package.json`, the Module 04 verifier, or any ML-service file. The new incident routes are registered from the existing sighting-route registration so the `index.ts` fixes remain untouched. A small optional script updates only module labels/features in `index.ts` and writes a backup first.

**Do not overwrite or rebuild these files for Module 05:**

- `services/ml-service/Dockerfile`
- `services/ml-service/requirements.txt`
- `services/ml-service/app/main.py` and `app/inference.py`
- `services/ml-service/models/best.pt`
- `services/api/src/index.ts` (preserve your corrected ioredis import and typed callback)
- `services/api/package.json` (Module 05 adds no npm dependency)
- `.env`, `data/evidence/`, and your PostgreSQL `postgres_data` volume

Keep the official YOLOv12 clone-based setup you have already verified. Do not copy files from older Module 03 ZIPs on top of your local code.

## Merge and run

1. Download `roadsight-module-05-upgrade.zip` and extract it to a temporary folder.
2. Copy the contents of `roadsight-module-05-overlay` into the existing `D:\RoadSight` folder, allowing the overlay's listed files to be overwritten. Check `PATCH_MANIFEST.md` first.
3. In PowerShell, run:

```powershell
cd D:\RoadSight
docker compose config --quiet
.\scripts\update-module-05-meta.ps1
docker compose build api web
docker compose up -d
docker compose ps
```

The metadata script is optional for functionality but keeps `/`, `/api/v1/health/*` and `/api/v1/meta` labels current. It narrowly edits module strings/features in the existing index and preserves your import/type fixes; it creates a backup under `%TEMP%` before writing.

The existing migration runner applies the additive `004_canonical_incident_matching.sql` migration at API startup. No database reset or new npm dependency is required. Rebuild **only** `api` and `web`; do not run `docker compose up --build` because that might rebuild the compatibility-sensitive YOLOv12 image from a floating upstream branch. **Never run `docker compose down -v`**; it can delete the PostgreSQL data volume.

If a Docker/npm download times out, inspect the actual failed service and retry the API/web build. Because `package.json` is unchanged, Docker should reuse the dependency layer when available:

```powershell
docker compose logs --tail=120 api
docker compose build --progress=plain api web
docker compose up -d
```

Do not change package versions to fix a network timeout, and do not rebuild `ml-service` as a workaround.

## Verification

```powershell
cd D:\RoadSight
.\scripts\verify-yolov12-container.ps1
.\scripts\verify-module-03.ps1
.\scripts\verify-module-04.ps1
.\scripts\verify-module-05.ps1
docker compose exec -T api npm test
docker compose exec -T api npm run typecheck
```

The Module 05 verification script queries `schema_migrations` and `information_schema` **directly in PostgreSQL**; it does not infer migration status from startup logs. It also verifies that the canonical incident catalogue requires authentication. Run image/video detection after the rebuild as a regression test.

## Matching behavior

When a user saves a Module 04 sighting, the exact same signed-media/evidence flow still runs. Matching occurs in the same database transaction as the sighting write:

- **Known location plus positive detections:** PostGIS retrieves nearby incident candidates. The matcher evaluates distance, observation-time gap, detector-class overlap and exact byte-identical media SHA-256 evidence.
- **Strong single match:** Link the sighting to that canonical incident with `match_status='matched'`.
- **No eligible match:** Create a `road_incidents` row in `status='candidate'`, with `severity='unknown'`, then link the sighting with `match_status='created_candidate'`.
- **Ambiguous candidates:** Leave the sighting unlinked and set `match_status='needs_review'`; the system does not pick a similarly scored candidate arbitrarily.
- **Unknown location:** Keep the sighting unlinked with `match_status='location_required'`.
- **Zero detections:** Do not create an incident; set `match_status='not_candidate'`.

Every saved sighting remains `review_status='pending'`. Automated matching does not establish authenticity, assign official severity, verify an incident, or change a repair/work-order status. Existing Module 04 sightings receive the migration's default `match_status='unmatched'`; a platform admin may process them deliberately in batches with the reconciliation endpoint.

## Endpoints added

- `GET /api/v1/incidents?limit=20&offset=0` — authenticated canonical incident catalogue. Optional `lat`, `lon`, and `radiusM` provide a nearby search (radius 10–5000 m).
- `GET /api/v1/incidents/:id` — authenticated detail with non-sensitive summaries of linked sightings.
- `POST /api/v1/incidents/reconcile-unmatched` — platform-admin-only reconciliation of up to 100 historical unmatched sightings. JSON body: `{ "limit": 50 }`.

The existing `GET /api/v1/sightings` and `GET /api/v1/sightings/:id` now include `incident_id`, `match_status`, `match_reason`, `matching_confidence`, and `match_details`. The dashboard adds the **Road-hazard candidates** board and the matching disposition to **Your submitted evidence**.

## Matching limits — explicit, not hidden

This release implements **spatial/time matching plus exact-file fingerprint and detector-class overlap**, not perceptual image similarity. SHA-256 matches byte-identical files; it will not recognize resized, recompressed or cropped copies. A match score is a heuristic score, not a calibrated probability. Perceptual hashes/embeddings and road-segment matching are future improvements. Unknown severity is intentional: detector confidence/box size is not enough to assign official hazard severity.

## Data and privacy

The migration is additive. Evidence files remain in `data/evidence/sightings/`; back up that directory and PostgreSQL separately. Public authenticated incident queries expose hazard/candidate fields and counts, not the evidence file path or the reporter's account ID. Sightings history remains user-scoped (platform admins may list all). Authority workflows for resolving ambiguous matches are planned for Module 06.
