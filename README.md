# RoadSight Module 08 upgrade

**Project root:** `D:\Projects\RoadSight`

This is a guarded source overlay, not a replacement repository. It adds live camera frame inference, detection overlays, role-aware workspaces, recurrence review, platform-admin organization listing/provisioning UI, and a fixed YOLO preflight script.

## Install

1. Extract the ZIP to a temporary folder.
2. Open PowerShell and run:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\roadsight-module-08-overlay\scripts\install-module-08.ps1 -ProjectRoot D:\Projects\RoadSight
   ```
3. The installer validates source hashes before writing, backs up patched files to `%TEMP%\RoadSight-Module08-Backups-*`, and refuses to overwrite unrecognized local edits.
4. It preserves `.env`, `best.pt`, ML files, prior migrations and database volumes.

## Build and verify

```powershell
cd D:\Projects\RoadSight
docker compose config --quiet
docker compose build api web
docker compose up -d
docker compose ps
docker compose exec -T api npm test
docker compose exec -T api npm run typecheck
docker compose exec -T web npm run typecheck
docker compose exec -T web npm run build
.\scripts\verify-module-08.ps1
.\scripts\verify-yolov12-container.ps1
```

Run Module 03–07 verification scripts as regression tests too. Do not run `docker compose down -v`, and do not rebuild `ml-service` for this module.

Full details: `payload/docs/module-08/README.md` and `payload/docs/module-08/TESTING.md`.

<!-- RoadSight Module 08 integration -->
## Module 08 — Final integration

Module 08 adds bounded browser live-camera inference, image/video bounding-box overlays, role-aware navigation, platform-admin organization/user provisioning UI, and human-reviewed recurrence candidates. Read `docs/module-08/README.md` for installation, privacy behavior, API details and limitations.
