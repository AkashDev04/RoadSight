# Module 03 verification checklist

Run from `D:\RoadSight` after merging the overlay and placing your compatible `best.pt` checkpoint under `services\ml-service\models`.

## 0. Unit/API test suite

On Windows with Python 3.11, run in an isolated development environment:

```powershell
cd D:\RoadSight\services\ml-service
py -3.11 -m venv .venv-test
.\.venv-test\Scripts\Activate.ps1
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
```

The automated endpoint tests use a fake detector; real checkpoint accuracy is assessed separately.

## 1. Compose and health

```powershell
docker compose config --quiet
docker compose up --build -d
docker compose ps
Invoke-RestMethod http://localhost:8000/health/live
Invoke-RestMethod http://localhost:8000/health/ready
Invoke-RestMethod http://localhost:8000/model/info
Invoke-RestMethod http://localhost:4000/api/v1/health/live
Invoke-RestMethod http://localhost:4000/api/v1/health/ready
```

Expected: liveness returns `alive`, model readiness returns `ready`, `model_loaded` is `true`, model task is `detect`, and the API readiness response is `healthy`. If no checkpoint is present, the ML service must stay live but readiness must return HTTP 503 with `checkpoint_missing`; prediction requests must not pretend to run a model.

## 2. Protected endpoint behavior

```powershell
$code = & curl.exe -s -o NUL -w "%{http_code}" -X POST http://localhost:4000/api/v1/detections/image
if ($code -ne "401") { throw "Expected unauthenticated request to return 401; got $code" }
"Unauthenticated detection request correctly rejected with HTTP $code"
```

Then sign in to the dashboard at `http://localhost:5173` and upload a valid photo. Verify the result shows class label, confidence, bounded image coordinates, a request ID and inference time. No database incident should be created in Module 03.

For an authenticated API call outside the UI, use an access token returned by `/api/v1/auth/login`:

```powershell
curl.exe --fail-with-body -H "Authorization: Bearer YOUR_ACCESS_TOKEN" -F "file=@D:\PATH\TO\road-photo.jpg" "http://localhost:4000/api/v1/detections/image?confidence=0.25"
curl.exe --fail-with-body -H "Authorization: Bearer YOUR_ACCESS_TOKEN" -F "file=@D:\PATH\TO\short-road-video.mp4" "http://localhost:4000/api/v1/detections/video?confidence=0.25"
```

Replace the sample paths and token. Do not publish or commit real access tokens.

## 3. Negative upload cases

Confirm an unsupported extension is rejected (HTTP 415), invalid image bytes are rejected (HTTP 400), an image larger than the configured limit is rejected (HTTP 413), invalid confidence values are rejected (HTTP 422), and a video over the configured duration is rejected (HTTP 413). These limits are defensive defaults and can be tuned via environment variables.

## 4. Model evaluation

Put a valid dataset YAML in `services\ml-service\datasets` and verify the YAML paths and class indices. Run `docker compose exec ml-service python -m app.evaluate --data /app/datasets/roadsight.yaml --split test`. Verify metrics JSON and plots appear under `services\ml-service\evaluation`. Do not report validation-set scores as held-out test performance.

## 5. Logs / recovery

```powershell
docker compose logs --tail=150 ml-service
docker compose logs --tail=100 api
docker compose logs --tail=100 web
```

This delivery was statically validated in the packaging environment. Full dependency installation, Docker image build and inference with your actual checkpoint must be verified on your Windows machine; the model weights are local and not bundled.
