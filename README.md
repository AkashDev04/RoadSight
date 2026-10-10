# RoadSight — Module 03: YOLO Detection Pipeline

Module 03 upgrades the existing `D:\RoadSight` project in-place. It adds model-backed image inference, sampled-video inference, protected API upload routes, visible results in the React dashboard, and a held-out evaluation command. It does **not** create official incidents or save uploaded evidence; location provenance and persisted sightings arrive in Module 04.

## Before copying

1. Stop the current stack with `Ctrl+C` or `docker compose down` from the existing project. `docker compose down` preserves the database volume; do not use `down -v`.
2. Extract this ZIP to a temporary folder.
3. Copy the contents of `roadsight-module-03-overlay` into your existing `D:\RoadSight` root and allow the listed paths to be overwritten.
4. Read `PATCH_MANIFEST.md`. Keep your real `.env` file; do not replace it with `.env.example`.
5. Copy the **YOLO object-detection checkpoint** from your pothole project into `D:\RoadSight\services\ml-service\models\best.pt`. Replace the source path below with the actual path to your working `best.pt`:

   ```powershell
   Copy-Item "C:\FULL\PATH\TO\YOUR\Pothole-Computer-Vision-Project-main\best.pt" "D:\RoadSight\services\ml-service\models\best.pt"
   ```

   The ZIP intentionally does not contain the model weights. Use the Ultralytics YOLO `.pt` detector, not the old TensorFlow/Keras `.h5` image-classification model. The checkpoint is loaded locally; the service will not download a model automatically.

## Run the Docker Compose version (CPU inference)

The default Compose ML container installs CPU-only PyTorch to work predictably on Windows/Docker Desktop. First-time builds download substantial ML dependencies and may take several minutes.

```powershell
cd D:\RoadSight
docker compose config --quiet
docker compose up --build -d
docker compose ps
```

Open the dashboard at `http://localhost:5173`, create/sign in to a citizen account, then use **Detect road hazards**. You can choose an image or a video, adjust the confidence threshold, and see class labels, confidence, bounding-box coordinates and sampled-frame results. The protected API checks the existing bearer token. Module 03 does not create a report or persist the media.

Useful checks:

```powershell
Invoke-RestMethod http://localhost:8000/health/live
Invoke-RestMethod http://localhost:8000/health/ready
Invoke-RestMethod http://localhost:8000/model/info
Invoke-RestMethod http://localhost:4000/api/v1/health/live
Invoke-RestMethod http://localhost:4000/api/v1/health/ready
```

A ready ML service should report `model_loaded: true`. If it reports `checkpoint_missing`, check that `services\ml-service\models\best.pt` exists on the host, then run `docker compose up --build -d ml-service api web`. If it reports `model_load_failed`, inspect `docker compose logs --tail=150 ml-service`; the checkpoint may have been trained with an incompatible Ultralytics/PyTorch version or may not be an object-detection model.

## Optional native Windows GPU inference (RTX 2050 / CUDA)

This advanced path uses a Python environment on Windows for CUDA inference while PostgreSQL, Redis, API and web remain in Docker. It is optional; first get the default CPU setup working. It assumes a working NVIDIA driver and a CUDA-capable PyTorch install. It does not claim that the CPU-only container uses the GPU.

1. In `D:\RoadSight\.env`, set `ML_SERVICE_URL=http://host.docker.internal:8001`. Do not change your JWT or database secrets. Save the file.
2. Start the stack and stop the duplicate CPU model container after the dependent API has started:

   ```powershell
   cd D:\RoadSight
   docker compose up --build -d
   docker compose stop ml-service
   ```

3. Open a second PowerShell window:

   ```powershell
   cd D:\RoadSight\services\ml-service
   py -3.11 -m venv .venv-gpu
   .\.venv-gpu\Scripts\Activate.ps1
   python -m pip install --upgrade pip
   python -m pip install torch==2.2.2+cu121 torchvision==0.17.2+cu121 --index-url https://download.pytorch.org/whl/cu121
   python -m pip install -r requirements.txt
   python -c "import torch; print('PyTorch:', torch.__version__); print('CUDA available:', torch.cuda.is_available()); print('GPU:', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'not available')"
   $env:MODEL_PATH = (Join-Path (Get-Location) "models\best.pt")
   $env:MODEL_DEVICE = "0"
   python -m uvicorn app.main:app --host 0.0.0.0 --port 8001
   ```

   Continue only if the CUDA check prints `True` and your NVIDIA GPU. Open `http://127.0.0.1:8001/health/ready` in a browser. Docker Desktop must be able to reach the host service through `host.docker.internal`; a restrictive Windows Firewall rule may need adjustment for private/local development. Do not expose port 8001 to the public internet. If this path is troublesome, restore `ML_SERVICE_URL=http://ml-service:8000`, set `MODEL_DEVICE=auto`, then run `docker compose up --build -d` for CPU mode.

## Limits and API

- Images: JPG/JPEG, PNG, WEBP, up to 20 MB and 20 million pixels by default.
- Videos: MP4, MOV, AVI, MKV, WEBM, up to 100 MB and 120 seconds by default.
- Video inference samples frames at roughly one-second intervals by default, capped at 120 sampled frames; it does not analyze every frame.
- Confidence threshold defaults to `0.25` and can be passed as `?confidence=0.25`.
- Model class labels come from the checkpoint. `severity_hint` is only populated when severity words are explicit in the class taxonomy; otherwise it is `unknown`. Bounding-box size alone is not treated as physical pothole severity.
- Uploaded media is not saved to the application database or an evidence directory in this module. The video route temporarily writes a local scratch file and deletes it after processing.

Endpoints:

- `GET /health/live` — process liveness, even if a checkpoint is missing
- `GET /health/ready` — ready only when the YOLO model loaded successfully
- `GET /model/info` — checkpoint state, labels and effective settings
- `POST /predict/image` and `POST /predict/video` — internal ML endpoints (multipart field `file`)
- `POST /api/v1/detections/image` and `/api/v1/detections/video` — API gateway routes requiring a signed-in bearer token

## Run the Module 03 service tests

With Python 3.11 available, activate the module's environment and install the development requirements if you want to run its test suite directly on Windows:

```powershell
cd D:\RoadSight\services\ml-service
py -3.11 -m venv .venv-test
.\.venv-test\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
```

The unit/API tests use a fake in-memory detector to check image/video request handling, response shape, confidence validation, and the missing-checkpoint readiness behavior. They do not evaluate the accuracy of your real checkpoint; use the held-out evaluation command below for that.

## Held-out model evaluation

Mount your YOLO dataset under `services\ml-service\datasets`. The dataset YAML must point to separate train/validation/test data and declare class names. Example `services\ml-service\datasets\roadsight.yaml`:

```yaml
path: /app/datasets/your_dataset
train: images/train
val: images/val
test: images/test
names:
  0: pothole
```

Make sure the actual directories and label files match the YAML, then run:

```powershell
docker compose exec ml-service python -m app.evaluate --data /app/datasets/roadsight.yaml --split test
```

Use `--split test` only for a dataset that was held out from training and tuning. If there is no test split, run `--split val` for a validation result and describe it honestly as validation—not final held-out test performance. Evaluation JSON and plots are written under `services\ml-service\evaluation`.

## Stop / logs

```powershell
docker compose logs --tail=150 ml-service
docker compose logs --tail=100 api
docker compose logs --tail=100 web
docker compose down
```

Do not use `docker compose down -v` unless you intentionally want to delete the local Postgres data volume.
