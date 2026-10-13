$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$required = @(
    'docker-compose.yml',
    'services/api/migrations/006_driver_map_alerts.sql',
    'services/api/src/routes/driver.ts',
    'services/api/src/domain/driver-alerts.ts',
    'apps/web/src/components/DriverMapPanel.tsx',
    'scripts/update-module-07-meta.ps1'
)
foreach ($relative in $required) {
    if (-not (Test-Path -LiteralPath (Join-Path $root $relative))) { throw "Required Module 07 file is missing: $relative. Run the merge steps again and inspect PATCH_MANIFEST.md." }
}
if (-not (Test-Path -LiteralPath (Join-Path $root 'services/api/migrations/005_authority_contractor_workflows.sql'))) {
    throw 'Module 06 migration is missing. Module 07 requires the previously passing Module 06 baseline.'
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
$migrationSql = "SELECT count(*)::text FROM schema_migrations WHERE version='006_driver_map_alerts.sql';"
$migrationOutput = (& docker compose exec -T database psql -U $dbUser -d $dbName -Atqc $migrationSql 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw "Could not query schema_migrations in PostgreSQL: $migrationOutput" }
Assert-Equal 'Module 07 migration recorded in PostgreSQL' $migrationOutput '1'

$schemaSql = @"
SELECT
 (SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='driver_alert_state') || '|' ||
 (SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='driver_alert_state' AND column_name='suppression_until') || '|' ||
 (SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='driver_alert_state' AND column_name='incident_id');
"@
$schemaOutput = (& docker compose exec -T database psql -U $dbUser -d $dbName -Atqc $schemaSql 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw "Could not query Module 07 schema in PostgreSQL: $schemaOutput" }
Assert-Equal 'Repeat-suppression schema exists' $schemaOutput '1|1|1'

$liveStatus = 0
for ($attempt = 1; $attempt -le 20; $attempt++) {
    try { $liveStatus = Get-HttpStatus 'http://localhost:4000/api/v1/health/live'; if ($liveStatus -eq 200) { break } } catch { }
    Start-Sleep -Seconds 2
}
Assert-Equal 'API liveness' "$liveStatus" '200'
$nearbyStatus = Get-HttpStatus 'http://localhost:4000/api/v1/driver/nearby?lat=16.7&lon=74.2'
Assert-Equal 'Nearby-driver route is registered and requires auth' "$nearbyStatus" '401'
$routeStatus = Get-HttpStatus 'http://localhost:4000/api/v1/driver/route-preview' 'POST'
Assert-Equal 'Route-preview route is registered and requires auth' "$routeStatus" '401'

Write-Host ''
Write-Host 'Module 07 verification checks passed.' -ForegroundColor Green
Write-Host 'This verifies migration/schema and authenticated route registration, not live route-provider availability or a real account flow.'
