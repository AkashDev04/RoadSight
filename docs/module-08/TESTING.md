# Module 08 test plan

Run from `D:\Projects\RoadSight` after the install script.

## Automated/source checks

```powershell
docker compose config --quiet
docker compose build api web
docker compose up -d
docker compose exec -T api npm test
docker compose exec -T api npm run typecheck
docker compose exec -T web npm run typecheck
docker compose exec -T web npm run build
.\scripts\verify-module-08.ps1
.\scripts\verify-yolov12-container.ps1
```

Run existing regressions too:

```powershell
.\scripts\verify-module-03.ps1
.\scripts\verify-module-04.ps1
.\scripts\verify-module-05.ps1
.\scripts\verify-module-06.ps1
.\scripts\verify-module-07.ps1
```

## Manual browser tests

- [ ] Citizen: image upload displays boxes over the original image and retains the no-detection/error states.
- [ ] Citizen: sampled video plays and boxes appear only near processed timestamps; pause/seek and confirm stale boxes are hidden away from sample times.
- [ ] Citizen: camera permission prompt appears only after Start camera; denied, unavailable, and busy-camera errors are actionable.
- [ ] Citizen: Start live analysis sends one reduced JPEG frame at a time; no overlapping requests; no audio is requested.
- [ ] Citizen: Pause analysis, verify the latest frame overlay is aligned with that exact analyzed snapshot, and save only after consent.
- [ ] Citizen: Stop camera and navigate away; the camera indicator turns off and device tracks are released.
- [ ] Citizen: verify the camera endpoint rejects unauthenticated requests and a sustained test respects the rate limit.
- [ ] Authority: run recurrence scan; verify candidates are scoped to its municipality and require positive detections, >=72-hour gap, <=50-metre distance and a reported location accuracy no worse than 50 metres. A nearby sighting may belong to a separate candidate incident; scanning does not merge it.
- [ ] Authority: confirm a recurrence with notes; the incident reopens, audit history is recorded and the report creator receives a notification.
- [ ] Authority: dismiss a candidate; incident remains resolved.
- [ ] Authority: attempt to review a different municipality's candidate; API returns not found/denied.
- [ ] Platform admin: list/create organizations and provision users using existing secure endpoints.
- [ ] Citizen/contractor/authority: verify role navigation only exposes relevant workspaces and all API authorization still holds.
- [ ] Re-run the Module 7 verify-hazard action with empty notes and confirm the optional notes field is omitted.
- [ ] Run the YOLO preflight with a real image and short video whose local paths contain spaces; confirm the command uses a container environment variable and does not edit `best.pt`.

## What the Module 08 verification script does

It queries PostgreSQL for migration `007_recurrence_review.sql`, checks the recurrence table schema, checks API liveness and expects HTTP 401 from the unauthenticated recurrence, admin organization and camera-frame endpoints. It checks API feature metadata. It does not prove the authenticated UI flows, browser camera behavior, external map provider, or actual YOLO inference; run the manual checks above.
