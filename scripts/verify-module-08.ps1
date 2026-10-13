$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$required = @(
    'docker-compose.yml',
    'services/api/migrations/007_recurrence_review.sql',
    'services/api/src/routes/recurrence.ts',
    'services/api/src/routes/incidents.ts',
    'services/api/src/domain/recurrence-policy.ts',
    'services/api/tests/recurrence-policy.test.ts',
    'apps/web/src/components/LiveCameraPanel.tsx',
    'apps/web/src/components/DetectionOverlay.tsx',
    'apps/web/src/components/RecurrenceReviewPanel.tsx',
    'apps/web/src/components/AdminOperationsPanel.tsx'
)
foreach ($relative in $required) {
    if (-not (Test-Path -LiteralPath (Join-Path $root $relative))) {
        throw "Required Module 08 file is missing: $relative. Re-run the Module 08 installer and inspect docs/module-08/README.md."
    }
}

function Get-DotEnvValue([string]$Name, [string]$Fallback) {
    $envPath = Join-Path (Get-Location) '.env'
    if (-not (Test-Path -LiteralPath $envPath)) { return $Fallback }
    $line = Get-Content -LiteralPath $envPath | Where-Object { $_ -match ('^\s*' + [regex]::Escape($Name) + '=') } | Select-Object -Last 1
    if (-not $line) { return $Fallback }
    $value = ($line -replace ('^\s*' + [regex]::Escape($Name) + '='), '').Trim()
    if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) { $value = $value.Substring(1, $value.Length - 2) }
    return $value
}
function Get-HttpStatus([string]$Url, [string]$Method = 'GET') {
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -Method $Method -TimeoutSec 5 -ErrorAction Stop
        return [int]$response.StatusCode
    } catch {
        $response = $_.Exception.Response
        if ($response -and $response.StatusCode) { return [int]$response.StatusCode }
        if ($response -and $response.StatusCode.value__) { return [int]$response.StatusCode.value__ }
        if ($_.Exception.Message -match '401') { return 401 }
        throw "Could not reach $Url. Start the API and retry. $($_.Exception.Message)"
    }
}
function Assert-Equal([string]$Name, [string]$Actual, [string]$Expected) {
    if ($Actual.Trim() -ne $Expected) { throw "$Name failed. Expected '$Expected', got '$($Actual.Trim())'." }
    Write-Host "PASS $Name" -ForegroundColor Green
}

$dbUser = Get-DotEnvValue 'POSTGRES_USER' 'roadsight'
$dbName = Get-DotEnvValue 'POSTGRES_DB' 'roadsight'
$migrationSql = "SELECT count(*)::text FROM schema_migrations WHERE version='007_recurrence_review.sql';"
$migrationOutput = (& docker compose exec -T database psql -U $dbUser -d $dbName -Atqc $migrationSql 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw "Could not query schema_migrations in PostgreSQL: $migrationOutput" }
Assert-Equal 'Module 08 migration recorded in PostgreSQL' $migrationOutput '1'

$schemaSql = @"
SELECT
 (SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='recurrence_review_events') || '|' ||
 (SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='recurrence_review_events' AND column_name='hours_after_resolution') || '|' ||
 (SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='recurrence_review_events' AND column_name='reviewed_by');
"@
$schemaOutput = (& docker compose exec -T database psql -U $dbUser -d $dbName -Atqc $schemaSql 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw "Could not query Module 08 schema in PostgreSQL: $schemaOutput" }
Assert-Equal 'Recurrence review schema exists' $schemaOutput '1|1|1'

$liveStatus = 0
for ($attempt = 1; $attempt -le 20; $attempt++) {
    try { $liveStatus = Get-HttpStatus 'http://localhost:4000/api/v1/health/live'; if ($liveStatus -eq 200) { break } } catch { }
    Start-Sleep -Seconds 2
}
Assert-Equal 'API liveness' "$liveStatus" '200'
Assert-Equal 'Recurrence scan requires authentication' "$(Get-HttpStatus 'http://localhost:4000/api/v1/recurrence/scan' 'POST')" '401'
Assert-Equal 'Recurrence review list requires authentication' "$(Get-HttpStatus 'http://localhost:4000/api/v1/recurrence/reviews')" '401'
Assert-Equal 'Admin organization list requires authentication' "$(Get-HttpStatus 'http://localhost:4000/api/v1/admin/organizations')" '401'
Assert-Equal 'Incident review catalogue requires authentication' "$(Get-HttpStatus 'http://localhost:4000/api/v1/incidents')" '401'
Assert-Equal 'Live camera inference requires authentication' "$(Get-HttpStatus 'http://localhost:4000/api/v1/detections/camera-frame' 'POST')" '401'

$meta = Invoke-RestMethod -Method Get -Uri 'http://localhost:4000/api/v1/meta' -TimeoutSec 5
if ($meta.module -ne '08-final-integration' -or $meta.features.liveCameraDetection -ne 'enabled_module_08' -or $meta.features.recurrenceReview -ne 'enabled_module_08') {
    throw 'Module 08 feature metadata was not returned by the running API. Rebuild api and inspect its logs.'
}
Write-Host 'PASS Module 08 feature metadata' -ForegroundColor Green

Write-Host ''
Write-Host 'Module 08 structural, migration and unauthenticated-route checks passed.' -ForegroundColor Green
Write-Host 'This script does not replace authenticated browser tests, live-camera permission tests, or actual inference checks.' -ForegroundColor Yellow
