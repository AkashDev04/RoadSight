# RoadSight Module 04 — Location, Metadata & Persistent Sightings

This is an **overlay upgrade** for the existing RoadSight project. It is not a separate project and does not include model weights. Copy the contents of `roadsight-module-04-overlay` into the permanent `D:\RoadSight` root.

## First: YOLOv12 compatibility checkpoint

Do not assume the checkpoint compatibility issue is solved just because the edited Dockerfile contains a clone command. The previously delivered Module 03 ZIP still contains `ultralytics==8.4.174`; the Dockerfile supplied after troubleshooting is a different local setup that clones the authors' YOLOv12 repository. I cannot see the live Docker container running on your PC, so Module 04 includes `scripts/verify-yolov12-container.ps1` to inspect the implementation actually imported by the running container, load the exact `best.pt`, and optionally run direct image/video inference.

The official YOLOv12 repository documents using its own clone and editable install rather than the unrelated PyPI implementation: <https://github.com/sunsmarterjie/yolov12>. This overlay intentionally **does not replace or change** `services/ml-service/Dockerfile`, `services/ml-service/requirements.txt`, `services/ml-service/app/inference.py`, or `services/ml-service/app/main.py`. Keep the custom compatibility work you have already made. Do not modify `best.pt`, synthesize a `qkv` layer, or blindly update package versions.

Run the compatibility preflight before treating the detector as healthy:

```powershell
cd D:\RoadSight
.\scripts\verify-yolov12-container.ps1
```

The script will fail when the current container cannot import the expected implementation or the model is not loaded as a detection model. A successful `/model/info` response with `model_loaded: true` proves the current container loaded that checkpoint; the optional direct inference smoke tests provide stronger image/video checks. Then repeat the normal Module 03 dashboard test.

## Merge and run

1. Keep your current stack and `.env` as they are. Extract this ZIP and copy the contents of `roadsight-module-04-overlay` into `D:\RoadSight`, allowing listed overlay files to be overwritten. Do not copy over the ML service files from an older Module 03 archive.
2. **Do not rebuild the ML service as part of this module.** Your current YOLOv12 Dockerfile clones a floating repository HEAD (`--depth 1` without a pinned commit). A blanket `docker compose up --build` could rebuild the compatibility-sensitive detector from a different upstream revision. Module 04 only needs the API and web images rebuilt; this leaves the current ML image/checkpoint runtime alone.
3. Create the evidence directory and rebuild only the changed application services:

```powershell
cd D:\RoadSight
New-Item -ItemType Directory -Force .\data\evidence | Out-Null
docker compose config --quiet
docker compose build api web
docker compose up -d
docker compose ps
```

The API adds `exifr` as a Node dependency. Rebuilding the API installs it. The additive SQL migration `003_sighting_evidence.sql` runs through the existing migration runner; no database reset is required. **Never run `docker compose down -v` for this upgrade**: `-v` removes the PostgreSQL volume and can delete your existing database data.

4. Verify the actual YOLO container, migration and auth boundary:

```powershell
.\scripts\verify-yolov12-container.ps1
.\scripts\verify-module-03.ps1
.\scripts\verify-module-04.ps1
```

Run the tests inside the API container:

```powershell
docker compose exec -T api npm test
docker compose exec -T api npm run typecheck
```

Open <http://localhost:5173>, sign in, run an image detection and a short video detection, and save a sighting from the results panel. After saving, refresh the page and confirm the record appears under **Your submitted evidence**.

## What this module adds

- Explicit location selection: image EXIF GPS, current browser GPS, manually entered coordinates, or unknown location.
- The application never silently substitutes the uploader's current location for an older photo or video.
- Browser GPS stores reported accuracy and the timestamp returned by the browser, and is labelled client-reported rather than hardware-attested.
- Image EXIF parsing extracts only a narrow allowlist: coordinates, positioning error, capture-time value and offset. Full EXIF, user comments, maker notes and camera serial numbers are not persisted.
- EXIF capture times are normalized into a timestamp only when an explicit UTC offset is present. When the offset is missing, the raw time is retained in the minimal metadata summary and no potentially misleading normalized timestamp is written.
- Video technical metadata (duration, FPS, frame count and sampled-frame count) is copied from the signed Module 03 inference result. **Embedded video GPS track parsing is not implemented**; video location must be chosen as current device GPS, manual coordinates, or unknown.
- A short-lived signed receipt binds the save action to the exact media SHA-256 digest and the server's Module 03 detection summary. The upload is rejected if a different file is sent or the receipt has expired.
- The uploaded media is stored on the local filesystem under generated UUID filenames, in `data/evidence/sightings/`, mounted into the API container. The database stores `local://sightings/<filename>`, SHA-256, detection summary, metadata summary, location, provenance and `pending` review status.
- `GET /api/v1/sightings` and `GET /api/v1/sightings/:id` return only the current user's sightings; platform administrators can list all. Other roles do not gain cross-user visibility in this module.
- Sightings with unknown location are accepted with null coordinates and explicit follow-up provenance. A sighting is not a canonical incident; Module 05 performs duplicate/spatial matching.

## Endpoints

- `POST /api/v1/detections/image` and `/video`: still the Module 03 authenticated detection endpoints; successful responses now also contain a 30-minute `sighting_receipt`.
- `POST /api/v1/sightings/image` and `POST /api/v1/sightings/video`: authenticated multipart save (`file`, `receipt`, `locationMode`, `consentToStoreMedia`; device/manual modes also require coordinates; device mode requires accuracy and GPS observation timestamp).
- `GET /api/v1/sightings?limit=20&offset=0`: authenticated, user-scoped history.
- `GET /api/v1/sightings/:id`: authenticated, user-scoped detail.

Supported location mode values are `exif`, `device_gps`, `manual_pin`, and `unknown`.

## Persistence and privacy notes

- Database changes are additive; Module 01 data and the existing PostgreSQL Docker volume remain intact.
- Evidence files are separate from PostgreSQL. Back up both the database and `data/evidence/`.
- Deleting a database row does not automatically delete its evidence file, and deleting the evidence folder can break evidence references. Avoid manual deletion unless intentional.
- This is local-development storage, not production object storage. Before public deployment, add retention rules, malware/file scanning, private authenticated evidence download, backup and deletion workflows, and audit/privacy policy review.
- A stored location or model prediction is not proof of authenticity or official severity. Every Module 04 sighting starts as `pending`.
