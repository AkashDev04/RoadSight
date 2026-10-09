# RoadSight — Module 01: Foundation

A runnable foundation for an AI-assisted road-hazard and repair-lifecycle platform.

## Included
- React + TypeScript + Vite dashboard shell
- Node.js + Express + TypeScript API gateway
- Python + FastAPI inference-service scaffold
- PostgreSQL + PostGIS and Redis using Docker Compose
- Initial spatial/domain schema and health checks
- Explicit-consent browser GPS diagnostic
- Windows PowerShell setup and verification instructions

The model is intentionally **not loaded in Module 01**. Actual YOLO inference, authentication, upload handling, map rendering, incident creation, duplicate matching, notifications, and authority workflows are future modules.

## Run on Windows
Prerequisites: Docker Desktop running with its WSL 2 backend and Docker Compose v2.

1. Extract this ZIP.
2. Open PowerShell inside `roadsight-module-01`.
3. Optional:
   ```powershell
   Copy-Item .env.example .env
   ```
4. Run:
   ```powershell
   docker compose up --build
   ```
5. Open:
   - Dashboard: http://localhost:5173
   - API readiness: http://localhost:4000/api/v1/health/ready
   - API liveness: http://localhost:4000/api/v1/health/live
   - ML health: http://localhost:8000/health/live

Stop using `Ctrl+C`, then `docker compose down`. To remove the local database volume too (destructive): `docker compose down -v`.

## GPS and media-location policy
RoadSight must distinguish **where media was captured** from **where the uploader is now**.

1. **Live capture:** after explicit consent, read device/browser geolocation and associate each observation with its timestamp, reported accuracy in metres, and source. For moving video, timestamp GPS samples and associate each detection with the nearest valid sample; do not assume all frames share one coordinate.
2. **Uploaded image/video:** prefer embedded capture GPS and capture-time metadata when present and parseable. Metadata can be missing, stripped, inaccurate, or spoofed; show the provenance and let the user confirm it or place a pin on the map.
3. **No trustworthy position:** ask the user to place a manual pin or mark the location unverified. Never silently use the uploader's current GPS as the origin of older media.
4. **Privacy:** only request location when the user chooses a location-aware action. Module 01's diagnostic displays the sample in the browser only; it does not send or persist the coordinates.
5. **Validation:** submitted coordinates and EXIF data are untrusted input. Validate ranges and accuracy; use evidence and authority review before creating official reports.

Browser geolocation requires permission and a secure context (HTTPS in production; `localhost` is normally allowed for local development). Desktop computers may not have GPS hardware, so manual pin selection remains important.

## Current endpoints
- `GET /api/v1/health/live` — API process health
- `GET /api/v1/health/ready` — checks PostgreSQL/PostGIS, Redis, and ML-service reachability
- `GET /api/v1/meta` — module metadata
- `GET /health/live` — ML service process health
- `GET /health/ready` — says the service is scaffold-only; model inference is not ready

## Database
Bootstrap schema creates `organizations`, `app_users`, `road_incidents`, `sightings`, `work_orders`, and `audit_events`. Incident/sighting coordinates use WGS84 geography points plus GiST spatial indexes. The schema is groundwork; authentication, business writes, and production DB permissions come later.

## Troubleshooting
- `docker` is not recognized: start/install Docker Desktop, then reopen PowerShell.
- WSL backend not ready: open Docker Desktop and wait until its engine is running.
- Services show down on first load: wait 20–60 seconds for initial image builds/health checks and refresh.
- Port occupied: change the host side of a port mapping in `docker-compose.yml` (e.g. `5174:5173`).
- GPS denied: allow location permission for localhost, check Windows Location Services, or use a GPS-capable phone during a later mobile test.
- Edited init SQL isn't applied: initialization scripts only run on first database creation. In a disposable dev database, `docker compose down -v` then restart; this deletes local database data.

## Security note
These settings are for local development only. Do not publicly expose this stack or use the sample database password in production. Public deployment requires proper secrets, HTTPS, secure authentication/authorization, upload limits, backups, retention controls, monitoring, and security review.
