# RoadSight Module 08 — Final integration

Module 08 is an additive patch for the existing `D:\Projects\RoadSight` tree. It adds:

- Browser live-camera preview with explicit permission, start/stop, and controlled JPEG frame inference through the authenticated API.
- A dedicated `POST /api/v1/detections/camera-frame` route with a bounded per-minute rate limit, preserving the regular image/video upload limiter.
- SVG bounding-box overlays on uploaded images and time-gated overlays on the original video only near the processed sample timestamps.
- Role-aware navigation and conditional workspaces for citizens, authorities, contractors and platform administrators.
- A recurrence review queue for evidence that appears at least 72 hours after a resolved incident and within 50 metres. A human authority/admin decision is required before an incident is reopened.
- Platform-admin organization listing and an admin panel using existing organization/user provisioning endpoints.
- A repaired YOLO preflight script that passes media paths through an environment variable rather than interpolating local paths into Python source.

## Safe installation

1. Extract `RoadSight-Module08-upgrade.zip` to a temporary folder.
2. Run the installer from PowerShell:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\roadsight-module-08-overlay\scripts\install-module-08.ps1 -ProjectRoot D:\Projects\RoadSight
   ```
3. The installer validates the hashes of all integration files against the exact source archive before making changes. If a file differs, it aborts before editing and asks you to reconcile that file.
4. It backs up every modified file under `%TEMP%\RoadSight-Module08-Backups-*`.
5. It does not modify `.env`, `best.pt`, ML Dockerfiles/requirements, existing migrations or PostgreSQL volumes.

## Build

```powershell
cd D:\Projects\RoadSight
docker compose config --quiet
docker compose build api web
docker compose up -d
docker compose ps
```

Do not rebuild `ml-service` for Module 08. No new npm or Python packages are added. Do not run `docker compose down -v`.

## Live camera

Camera access requires browser permission and a secure context (localhost works for local development; deployed sites should use HTTPS). The browser sends a reduced JPEG snapshot every ~3 seconds while live analysis is enabled. Requests are sequential, use the existing authenticated inference service, and are capped by a dedicated 25-requests/minute limiter. Camera audio is never requested. Stopping or unmounting the panel stops media tracks.

The UI shows the latest analyzed frame with boxes over that exact frame. It does not draw old detections over a newer moving camera image. Camera snapshots are not persisted unless the user explicitly consents and saves the analyzed frame through the existing signed receipt/evidence workflow.

## Video overlays

The video player displays bounding boxes only close to timestamps of frames actually processed by the ML service. Other frames were not analyzed, so the UI says so rather than pretending the model ran continuously. This is a sampled-frame overlay, not a live video stream or frame-by-frame tracking system.

## Recurrence review

The scan considers a sighting with a positive detector count observed at least 72 hours after a resolved incident and within 50 metres of that incident. Sightings with a reported GPS accuracy worse than 50 metres are excluded. The sighting may already belong to a separate candidate incident; the scan only creates a review relationship. A unique `(incident_id, sighting_id)` prevents duplicate review rows. Scanning does not alter incident status. An authority in the incident's municipality or a platform administrator must provide review notes and explicitly confirm or dismiss the candidate. Confirmation reopens the incident in a transaction and records an audit event/notification.

This is a manually triggered scan in Module 08; no background scheduler is configured yet. Do not claim recurrence is automatically monitored daily until a scheduler/worker is added and verified.

## Known limitations

- Live inference speed depends on the CPU/GPU runtime and network/API latency; the UI rate is bounded, not guaranteed to be real-time.
- The UI uses a snapshot cadence rather than WebSocket/WebRTC streaming.
- The platform-admin panel provisions organizations and users and lists users; user deactivation/password reset are not exposed by the current API and are not simulated.
- Full Docker/PostgreSQL and browser tests must be run on the target Windows machine.
