[CmdletBinding()]
param()
$ErrorActionPreference = "Stop"

Write-Host "RoadSight / YOLOv12 container compatibility preflight" -ForegroundColor Cyan
Write-Host "This checks the running container; it does not change best.pt or patch model layers." -ForegroundColor Yellow

$versionCommand = 'import inspect, torch, ultralytics; from ultralytics.nn.modules.block import AAttn; print("torch:", torch.__version__); print("cuda_available:", torch.cuda.is_available()); print("implementation:", ultralytics.__file__); print("version:", getattr(ultralytics, "__version__", "unknown")); print("AAttn_source:", inspect.getsourcefile(AAttn)); print("AAttn_init:", inspect.signature(AAttn.__init__))'
$versionOutput = & docker compose exec -T ml-service python -c $versionCommand 2>&1
$versionExitCode = $LASTEXITCODE
$versionOutput | ForEach-Object { Write-Host $_ }
if ($versionExitCode -ne 0) { throw "The running ML container cannot import the expected YOLOv12 implementation. Inspect the ML Dockerfile, requirements and logs before proceeding." }
$implementationLine = $versionOutput | Where-Object { "$_" -match '^implementation:' } | Select-Object -First 1
if (-not $implementationLine -or $implementationLine -notmatch '/opt/yolov12/ultralytics/') {
  throw "The running container is not importing Ultralytics from /opt/yolov12. This can mean the old PyPI implementation is still installed. Do not assume best.pt compatibility is fixed; inspect the Dockerfile and rebuild the ML service deliberately."
}
Write-Host "PASS YOLOv12 implementation source is /opt/yolov12" -ForegroundColor Green

$info = Invoke-RestMethod -Method Get -Uri "http://localhost:8000/model/info" -TimeoutSec 20
if (-not $info.model_loaded -or $info.task -ne "detect") {
  Write-Host "ML model status: $($info.load_state); loaded=$($info.model_loaded); task=$($info.task)" -ForegroundColor Red
  docker compose logs --tail=160 ml-service
  throw "The actual container has not proved compatibility with services/ml-service/models/best.pt. Do not proceed assuming this issue is resolved."
}
Write-Host "PASS loaded checkpoint: $($info.checkpoint_name); classes: $($info.classes -join ', '); device: $($info.device)" -ForegroundColor Green

$imagePath = Read-Host "Optional: paste a local road IMAGE path for direct container inference (press Enter to skip)"
if ($imagePath) {
  if (-not (Test-Path -LiteralPath $imagePath -PathType Leaf)) { throw "Image file not found: $imagePath" }
  $containerName = "roadsight-module3-image" + [System.IO.Path]::GetExtension($imagePath).ToLowerInvariant()
  & docker compose cp $imagePath "ml-service:/tmp/$containerName"
  if ($LASTEXITCODE -ne 0) { throw "Could not copy the smoke-test image to the ML container." }
  $containerMediaPath = "/tmp/$containerName"
  $imageCommand = "import os; from ultralytics import YOLO; m=YOLO('/app/models/best.pt'); r=m.predict(source=os.environ['ROADSIGHT_PREFLIGHT_MEDIA'], device='cpu', imgsz=640, verbose=False); print('image_predictions:', len(r), 'boxes:', [len(x.boxes) if x.boxes is not None else 0 for x in r])"
  & docker compose exec -T -e "ROADSIGHT_PREFLIGHT_MEDIA=$containerMediaPath" ml-service python -c $imageCommand
  if ($LASTEXITCODE -ne 0) { throw "Direct image inference failed in the running container. Inspect the traceback and ML service logs." }
  Write-Host "PASS direct image inference in the current container" -ForegroundColor Green
}

$videoPath = Read-Host "Optional: paste a short local road VIDEO path (under 10 seconds; press Enter to skip)"
if ($videoPath) {
  if (-not (Test-Path -LiteralPath $videoPath -PathType Leaf)) { throw "Video file not found: $videoPath" }
  $containerName = "roadsight-module3-video" + [System.IO.Path]::GetExtension($videoPath).ToLowerInvariant()
  & docker compose cp $videoPath "ml-service:/tmp/$containerName"
  if ($LASTEXITCODE -ne 0) { throw "Could not copy the smoke-test video to the ML container." }
  $containerMediaPath = "/tmp/$containerName"
  $videoCommand = "import os; from ultralytics import YOLO; m=YOLO('/app/models/best.pt'); r=m.predict(source=os.environ['ROADSIGHT_PREFLIGHT_MEDIA'], device='cpu', imgsz=640, verbose=False, stream=False); print('video_frame_results:', len(r), 'total_boxes:', sum(len(x.boxes) if x.boxes is not None else 0 for x in r))"
  & docker compose exec -T -e "ROADSIGHT_PREFLIGHT_MEDIA=$containerMediaPath" ml-service python -c $videoCommand
  if ($LASTEXITCODE -ne 0) { throw "Direct short-video inference failed in the running container. Inspect the traceback and ML service logs." }
  Write-Host "PASS direct short-video inference in the current container" -ForegroundColor Green
}

Write-Host "Preflight finished. Also run scripts\verify-module-03.ps1 and Module 04's authenticated dashboard flow for API-level regression." -ForegroundColor Cyan
