[CmdletBinding()]
param(
    [string]$BaseUrl = "http://localhost:4000",
    [string]$MlUrl = "http://localhost:8000"
)
$ErrorActionPreference = "Stop"

function Test-JsonEndpoint([string]$Label, [string]$Url) {
    try {
        $body = Invoke-RestMethod -Uri $Url -Method Get -TimeoutSec 10
        Write-Host "PASS $Label" -ForegroundColor Green
        return $body
    } catch {
        Write-Host "FAIL $Label : $($_.Exception.Message)" -ForegroundColor Red
        throw
    }
}

Write-Host "RoadSight Module 03 smoke test" -ForegroundColor Cyan
$api = Test-JsonEndpoint "API liveness" "$BaseUrl/api/v1/health/live"
$mlLive = Test-JsonEndpoint "ML liveness" "$MlUrl/health/live"
Write-Host "ML state: $($mlLive.load_state); model_loaded: $($mlLive.model_loaded)"

try {
    $mlReady = Test-JsonEndpoint "ML readiness" "$MlUrl/health/ready"
    $info = Test-JsonEndpoint "Model info" "$MlUrl/model/info"
    if (-not $info.model_loaded -or $info.task -ne "detect") {
        throw "A loaded detection checkpoint is required for Module 03 testing."
    }
    Write-Host "Checkpoint: $($info.checkpoint_name); device: $($info.device); classes: $($info.classes -join ', ')" -ForegroundColor Green
} catch {
    Write-Host "The ML service is live but not ready. Check services\ml-service\models\best.pt and ML logs." -ForegroundColor Yellow
    throw
}

$code = & curl.exe -s -o NUL -w "%{http_code}" -X POST "$BaseUrl/api/v1/detections/image"
if ($LASTEXITCODE -ne 0) { throw "curl.exe failed while checking the protected endpoint." }
if ($code -ne "401") { throw "Expected unauthenticated detection request to return HTTP 401; got $code." }
Write-Host "PASS unauthenticated upload is rejected (HTTP 401)" -ForegroundColor Green

Write-Host "Health/auth smoke tests passed. Sign in to the dashboard and run an image/video detection to verify your checkpoint end-to-end." -ForegroundColor Cyan
