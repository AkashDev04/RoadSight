# Module 04 testing checklist

## 0. Verify actual YOLOv12 runtime before blaming or changing Module 04

From `D:\RoadSight`, run:

```powershell
.\scripts\verify-yolov12-container.ps1
```

It reports PyTorch version, CUDA availability, the imported Ultralytics/YOLOv12 source file and AAttn constructor signature, then checks `/model/info`. Use the optional direct image/video inference prompts. This inspects the **running container**, not just the Dockerfile. If the model doesn't load, inspect `docker compose logs --tail=160 ml-service`; do not patch `best.pt` or fake a qkv layer.

## 1. Build and health

```powershell
docker compose config --quiet
docker compose build api web
docker compose up -d
docker compose ps
Invoke-RestMethod http://localhost:4000/api/v1/health/live
Invoke-RestMethod http://localhost:8000/health/live
Invoke-RestMethod http://localhost:8000/model/info
```

Expected: API liveness succeeds; the ML model reports `model_loaded: true` and `task: detect`. Module 04 commands deliberately do not rebuild `ml-service`, to avoid changing the floating YOLOv12 source revision. If the ML container needs rebuilding, pin the known-good YOLOv12 Git commit first and verify the separate Module 03 compatibility flow.

## 2. API tests

```powershell
docker compose exec -T api npm test
docker compose exec -T api npm run typecheck
.\scripts\verify-module-03.ps1
.\scripts\verify-module-04.ps1
```

Expected unit coverage:

- EXIF GPS is only selected when EXIF mode was explicit.
- Missing EXIF GPS does not silently fall back to browser GPS or typed coordinates.
- EXIF GPS mode is rejected for video.
- Device GPS includes accuracy and observation time.
- Out-of-range coordinates, invalid accuracy and stale timestamps are rejected.
- Unknown-location reports can be saved with null coordinates and explicit follow-up provenance.

## 3. Dashboard regression: Module 03 still works

1. Open `http://localhost:5173` and sign in.
2. Select a road image, run detection, and confirm the class, confidence, boxes and metrics still display.
3. Select a short road video, run detection, and confirm sampled-frame timestamps and results still display.
4. Try while logged out; both the detection and sighting-save actions must remain protected.
5. Save the original image as a sighting (the save request reuses the same bytes plus the server-signed receipt; it does not rerun YOLO).
6. Refresh the page. The saved record should remain in “Your submitted evidence”.

## 4. Location provenance cases

- **EXIF image:** choose embedded GPS. If embedded GPS exists, the database source is `exif_gps`; if not, the server returns a clear `exif_gps_not_found` response and does not substitute current GPS.
- **Device GPS:** click the location button and save. Source must be `device_gps`, accuracy and browser timestamp are stored. Use this only if current location is also where the media was recorded.
- **Manual coordinates:** enter valid latitude/longitude. Source is `manual_pin`; accuracy remains unknown.
- **Unknown:** save without coordinates. DB latitude/longitude remain null, source is `unknown`, and provenance says follow-up is required.
- **Tampered media:** after running detection, change the selected file (or select a different file) and attempt saving with the old receipt. It must be rejected because the SHA-256 doesn't match.
- **Expired receipt:** wait more than 30 minutes after detection, then attempt to save. It should request a new detection.

## 5. Persistence inspection

```powershell
docker compose exec -T database psql -U roadsight -d roadsight -c "SELECT id, location_source, latitude, longitude, media_kind, review_status, evidence_uri, created_at FROM sightings ORDER BY created_at DESC LIMIT 10;"
Get-ChildItem .\data\evidence\sightings
```

If `.env` changes the database name/user, substitute the configured values in the psql command. The local evidence folder and database must both be backed up.

## Known limitations

- Full Docker build/runtime tests must be executed on the developer machine; this build environment has no Docker daemon and cannot inspect the user's live container.
- Embedded image GPS parsing depends on the media actually containing supported EXIF/GPS tags. Many messaging apps strip them.
- Embedded GPS telemetry extraction from video is not implemented. The app never guesses from current browser GPS unless the user explicitly selects that source.
- EXIF capture time is converted to a database timestamp only when an explicit UTC offset exists; otherwise the raw time is kept in the minimal metadata summary.
- Evidence access/download workflows, automatic retention/deletion, malware scanning and production object storage are future hardening tasks.
