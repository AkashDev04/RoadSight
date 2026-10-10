# Module 03 overlay manifest

Copy the **contents** of this folder into the existing `D:\RoadSight` project root. This is a patch/overlay, not a complete standalone project. Merge the named paths and do not remove other files.

## New files

- `services/ml-service/app/inference.py` — local YOLO checkpoint loader, bounded model settings, serialized boxes and summaries.
- `services/ml-service/app/evaluate.py` — Ultralytics validation CLI for a held-out dataset split.
- `services/ml-service/tests/test_inference_api.py` and `requirements-dev.txt` — automated image/video API tests using a fake detector.
- `services/ml-service/app/__init__.py` — package marker.
- `services/ml-service/.dockerignore` — keeps local weights, datasets, virtual environments and test files out of the container build context.
- `services/api/src/routes/detections.ts` — authenticated, rate-limited image/video upload proxy.
- `apps/web/src/components/DetectionPanel.tsx` — signed-in dashboard upload form and results.
- `services/ml-service/models/README.md` — checkpoint placement instructions.
- `services/ml-service/datasets/README.md` — evaluation dataset instructions.
- `services/ml-service/evaluation/README.md` — evaluation artifact directory notes.
- `scripts/verify-module-03.ps1` — local health and auth smoke checks.

## Replaced files

- `docker-compose.yml` — model/settings mounts, CPU inference defaults, configurable ML service URL, localhost-only ML port binding.
- `.env.example` — Module 03 inference settings (do not replace a real `.env`).
- `services/ml-service/Dockerfile`, `services/ml-service/requirements.txt`, `services/ml-service/app/main.py` — real image/video inference service.
- `services/api/package.json`, `services/api/src/index.ts` — Multer dependencies, detection route registration, readiness/model status.
- `apps/web/src/components/AuthPanel.tsx` — passes the in-memory access token/session to the protected detection panel and clears it on sign-out.
- `apps/web/src/App.tsx`, `apps/web/src/styles.css` — Module 03 dashboard and detection UI.
- `README.md`, `MODULES.md`, `TESTING.md`, `CHANGELOG.md`.

## Preserve

- Keep `.env`, including `JWT_ACCESS_SECRET`, database settings and any deliberate `ML_SERVICE_URL` setting.
- Keep the `postgres_data` volume. Module 03 adds no database migration and does not alter existing data.
- Put your own YOLO detection checkpoint at `services/ml-service/models/best.pt`. It is not included in this overlay and should not be committed to Git.
- Keep your model's licence and dataset source information alongside your project documentation.

## Operational notes

- Default Compose inference installs CPU-only PyTorch. Native Windows CUDA inference is optional and described in `README.md`.
- The ML service process remains live when the checkpoint is missing, but readiness and prediction requests report `503 model_not_loaded`.
- Media is not stored as an incident in Module 03; that workflow is reserved for Module 04.
