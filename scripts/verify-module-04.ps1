[CmdletBinding()]
param(
  [string]$BaseUrl = "http://localhost:4000",
  [string]$MlUrl = "http://localhost:8000"
)
$ErrorActionPreference = "Stop"

function Assert-True([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw $Message }
  Write-Host "PASS $Message" -ForegroundColor Green
}

Write-Host "RoadSight Module 04 verification" -ForegroundColor Cyan
$apiLive = Invoke-RestMethod -Method Get -Uri "$BaseUrl/api/v1/health/live" -TimeoutSec 10
Assert-True ($apiLive.status -eq "alive") "API is live"

$mlInfo = Invoke-RestMethod -Method Get -Uri "$MlUrl/model/info" -TimeoutSec 10
Assert-True ([bool]$mlInfo.model_loaded -and $mlInfo.task -eq "detect") "YOLO checkpoint loads as an object detector"
Write-Host "Checkpoint: $($mlInfo.checkpoint_name); device: $($mlInfo.device); classes: $($mlInfo.classes -join ', ')" -ForegroundColor Green

$apiMeta = Invoke-RestMethod -Method Get -Uri "$BaseUrl/api/v1/meta" -TimeoutSec 10
Assert-True ($apiMeta.features.persistentSightings -eq "enabled_module_04") "API advertises Module 04 sighting persistence"

$unauthStatus = & curl.exe -s -o NUL -w "%{http_code}" "$BaseUrl/api/v1/sightings?limit=1"
if ($LASTEXITCODE -ne 0) { throw "curl.exe could not reach the sightings endpoint." }
Assert-True ($unauthStatus -eq "401") "Unauthenticated sighting history is rejected with HTTP 401"

# Verify the migration against PostgreSQL, not transient startup logs.
$migration = & docker compose exec -T database psql -U roadsight -d roadsight -tA -c "SELECT version FROM schema_migrations WHERE version = '003_sighting_evidence.sql';"
if ($LASTEXITCODE -ne 0) { throw "Could not query the database migration history." }
$migrationText = ($migration -join "`n").Trim()
Assert-True ($migrationText -eq "003_sighting_evidence.sql") "Module 04 additive sightings migration is recorded in the database"

Write-Host "PASS Module 04 basic checks. Now perform image and short-video regression checks in the dashboard." -ForegroundColor Cyan
Write-Host "Open http://localhost:5173, sign in, run detection on one image and one short video, then save an image sighting with each available location mode." -ForegroundColor Yellow


