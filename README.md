# RoadSight — Modules 01–02

RoadSight is a modular AI-assisted road-hazard reporting and repair-lifecycle platform. This project tree combines **Module 01 (foundation)** with **Module 02 (identity and permissions)**.

## What's implemented now

- React + TypeScript + Vite dashboard.
- Node.js + Express + TypeScript API gateway.
- Python + FastAPI ML-service scaffold (the YOLO detector is not loaded yet).
- PostgreSQL + PostGIS and Redis using Docker Compose.
- Citizen registration and login; privileged roles cannot be selected at public signup.
- bcrypt password hashing, 15-minute access JWTs, and 30-day opaque refresh tokens stored as SHA-256 hashes.
- Refresh-token rotation and server-side revocation on logout.
- Platform-admin bootstrap command, admin-only organization/user provisioning, role guards, organization scope guard, and audit events for key identity operations.
- Additive, checksummed SQL migrations. Existing Module 01 database volumes and records are preserved.

## Update an existing `D:\RoadSight` project

Module 02 is an **overlay ZIP**, not a second project. Extract its contents directly into the existing project root and allow files included in the patch to overwrite matching files. Do not delete the project, your `.env`, or the Docker database volume. Review `PATCH_MANIFEST.md` first.

### 1. Add a JWT secret to your existing `.env`

Open PowerShell at your project root. This adds a secret only if it is missing and preserves existing settings:

```powershell
cd D:\RoadSight
if (-not (Test-Path .env)) { throw "Existing .env was not found. Create it from .env.example first, then set your database values." }
$secretLine = Select-String -Path .env -Pattern '^JWT_ACCESS_SECRET=' | Select-Object -First 1
if (-not $secretLine -or $secretLine.Line -match 'replace_with_a_random_secret') {
  $bytes = New-Object byte[] 48
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()
  $secret = [Convert]::ToBase64String($bytes)
  if ($secretLine) {
    $envText = [System.IO.File]::ReadAllText((Join-Path (Get-Location) '.env'))
    $envText = $envText -replace '(?m)^JWT_ACCESS_SECRET=.*$', "JWT_ACCESS_SECRET=$secret"
    [System.IO.File]::WriteAllText((Join-Path (Get-Location) '.env'), $envText, ([System.Text.UTF8Encoding]::new($false)))
  } else {
    Add-Content .env "JWT_ACCESS_SECRET=$secret"
  }
  $secret = $null; $bytes = $null
}
if (-not (Select-String -Path .env -Pattern '^REFRESH_COOKIE_SECURE=' -Quiet)) {
  Add-Content .env 'REFRESH_COOKIE_SECURE=false'
}
```

`REFRESH_COOKIE_SECURE=false` is only for local HTTP development. Use `true` behind HTTPS in a deployment. Never reuse the sample database password or a development JWT secret in production.

### 2. Rebuild and start the project

```powershell
docker compose config --quiet
docker compose up --build
```

The API applies `services/api/migrations/002_identity.sql` at startup. It does not reset the database. Keep this terminal open.

Open `http://localhost:5173`. The identity panel supports citizen signup/sign-in. Existing service checks remain on the dashboard.

### 3. Create the first platform administrator (one time)

Open a **second PowerShell** in `D:\RoadSight` after the API is healthy. Read the credentials without placing the password directly in command history:

```powershell
$env:ADMIN_EMAIL = Read-Host 'Platform admin email'
$env:ADMIN_DISPLAY_NAME = Read-Host 'Platform admin display name'
$securePassword = Read-Host 'Platform admin password (12+ chars, upper/lower/number)' -AsSecureString
$env:ADMIN_PASSWORD = (New-Object System.Net.NetworkCredential('', $securePassword)).Password
docker compose exec -e "ADMIN_EMAIL=$env:ADMIN_EMAIL" -e "ADMIN_DISPLAY_NAME=$env:ADMIN_DISPLAY_NAME" -e "ADMIN_PASSWORD=$env:ADMIN_PASSWORD" api npm run admin:create
Remove-Item Env:ADMIN_EMAIL, Env:ADMIN_DISPLAY_NAME, Env:ADMIN_PASSWORD
$securePassword = $null
```

The command fails if that email already exists; it will not change an existing account. Do not create a platform administrator through public signup. In production, use a managed secret and a controlled bootstrap procedure.

Sign in to the API as admin using the verification script or a REST client. Platform admins can create municipality/contractor organizations and provision authority/contractor accounts. Citizens use the dashboard's public signup.

### 4. Run the module verification script

```powershell
.\scripts\verify-module-02.ps1
# If API_PORT differs from 4000:
.\scripts\verify-module-02.ps1 -BaseUrl 'http://localhost:4010/api/v1'
```

It checks login, protected `/me`, organization creation/provisioning, same-organization access, denial across organizations, citizen-role denial, refresh-token rotation, and logout revocation. The script asks for your admin email/password and creates uniquely named test records; it does not delete existing records.

### 5. Useful checks and logs

```powershell
docker compose ps -a
Invoke-RestMethod http://localhost:4000/api/v1/health/live
Invoke-RestMethod http://localhost:4000/api/v1/meta
docker compose logs --tail=100 api
docker compose logs --tail=100 web
```

Stop services with `Ctrl+C`, then `docker compose down`. **Do not run `docker compose down -v`** unless you intentionally want to delete the local database volume.

## API endpoints

| Method | Endpoint | Access |
|---|---|---|
| POST | `/api/v1/auth/register` | Public; creates citizen only |
| POST | `/api/v1/auth/login` | Public; rate limited |
| POST | `/api/v1/auth/refresh` | HttpOnly refresh cookie; token rotation |
| POST | `/api/v1/auth/logout` | Revokes the presented refresh session |
| GET | `/api/v1/auth/me` | Valid access JWT |
| POST | `/api/v1/admin/organizations` | Platform admin |
| POST | `/api/v1/admin/users` | Platform admin; cannot create platform admins |
| GET | `/api/v1/admin/users?page=1&limit=25` | Platform admin |
| GET | `/api/v1/organizations/:organizationId/members` | Same-org authority or platform admin |
| GET | `/api/v1/health/live` | Public health check |
| GET | `/api/v1/health/ready` | Public dependency check |

Protected APIs require `Authorization: Bearer <accessToken>`. Access tokens expire after 15 minutes. The refresh token is opaque, is delivered in an HttpOnly cookie, is never returned in JSON, and its hash alone is stored in PostgreSQL. Refresh tokens rotate at refresh time; logout revokes the presented session. Access tokens already issued remain valid until expiry, so sensitive handlers must also load the user's current active/role/org state, as the included middleware does.

## GPS and uploaded-media location policy

RoadSight must distinguish **where media was captured** from **where the uploader is now**.

1. **Live capture:** request device/browser location only after explicit user action. Associate observations with timestamp, reported accuracy in metres and source. For moving video, timestamp GPS samples and associate each detection with the nearest valid sample; do not assume every frame has the same coordinates.
2. **Uploaded image/video:** prefer validated embedded capture GPS and capture-time metadata when available. Metadata may be absent, stripped, inaccurate or spoofed; show its provenance and allow confirmation or a manual map pin.
3. **No trustworthy position:** ask the user to place a manual pin or mark the location unverified. Never silently use the uploader's current GPS as the location of older media.
4. **Privacy:** location is opt-in. Module 01's diagnostic shows the sample locally in the browser and does not send or persist coordinates.
5. **Validation:** treat submitted coordinates and EXIF data as untrusted. Validate latitude/longitude ranges and accuracy, and require evidence/authority review before treating a report as official.

Browser geolocation requires permission and a secure context (HTTPS in production; `localhost` is normally allowed in local development). Desktop computers may not have GPS hardware, so manual pin selection remains important in the later ingestion module.

## Health endpoints

- `GET /api/v1/health/live` — API process liveness.
- `GET /api/v1/health/ready` — checks PostgreSQL/PostGIS, Redis and ML-service reachability.
- `GET /api/v1/meta` — module and feature metadata.
- `GET /health/live` — ML-service liveness.
- `GET /health/ready` — ML-service readiness; it remains scaffold-only until Module 03 integrates the model.

## Troubleshooting

- `docker` is not recognized: start/install Docker Desktop, then reopen PowerShell.
- WSL backend is not ready: open Docker Desktop and wait until its engine is running.
- Services are not healthy on first start: wait 20–60 seconds for builds and health checks, then inspect `docker compose ps -a` and `docker compose logs --tail=100 api`.
- Port occupied: change the host side of the mapping in `docker-compose.yml` (for example `5174:5173`). Update `CORS_ORIGIN` if you change the web host port.
- GPS denied/unavailable: allow browser location permission, check Windows Location Services, or use a future manual map pin; a desktop may not have GPS hardware.
- Migration startup fails: inspect the API logs. Do not edit a migration that has already been applied; add a new numbered migration instead.

## Important boundaries

This is a local engineering project, not a production deployment recipe. Before public launch add HTTPS, managed secrets, database least-privilege grants, backups, monitoring, a distributed rate-limit store, email verification/password recovery, account lockout policy, privacy/retention policy, and a security review. Module 03 will integrate the actual YOLO checkpoint; Module 04 will persist incident sightings with capture-location provenance.
