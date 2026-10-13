$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
if (-not (Test-Path (Join-Path $root 'docker-compose.yml')) -or -not (Test-Path (Join-Path $root 'services/api/migrations/005_authority_contractor_workflows.sql'))) {
    throw 'Run this script from D:\RoadSight after merging Module 06.'
}

function Get-DotEnvValue([string]$Name, [string]$Fallback) {
    $envPath = Join-Path (Get-Location) '.env'
    if (-not (Test-Path $envPath)) { return $Fallback }
    $line = Get-Content $envPath | Where-Object { $_ -match ('^\s*' + [regex]::Escape($Name) + '=') } | Select-Object -Last 1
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
        if ($_.Exception.Message -match '404') { return 404 }
        throw "Could not reach $Url. Start the API and retry. $($_.Exception.Message)"
    }
}

function Assert-Equal([string]$Name, [string]$Actual, [string]$Expected) {
    if ($Actual.Trim() -ne $Expected) { throw "$Name failed. Expected '$Expected', got '$($Actual.Trim())'." }
    Write-Host "PASS $Name" -ForegroundColor Green
}

$dbUser = Get-DotEnvValue 'POSTGRES_USER' 'roadsight'
$dbName = Get-DotEnvValue 'POSTGRES_DB' 'roadsight'
$migrationSql = "SELECT count(*)::text FROM schema_migrations WHERE version='005_authority_contractor_workflows.sql';"
$migrationCount = ''
$migrationOutput = ''
for ($attempt = 1; $attempt -le 20; $attempt++) {
    $migrationOutput = (& docker compose exec -T database psql -U $dbUser -d $dbName -Atqc $migrationSql 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -eq 0 -and $migrationOutput -eq '1') { $migrationCount = $migrationOutput; break }
    Start-Sleep -Seconds 2
}
if ($migrationCount -ne '1') { throw "Module 06 migration was not verified in PostgreSQL after 40 seconds. Last output: $migrationOutput. Check API startup logs and query schema_migrations directly." }
Assert-Equal 'Module 06 migration applied in PostgreSQL' $migrationCount '1'

$schemaSql = @"
SELECT
 (SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='road_incidents' AND column_name='authority_organization_id') || '|' ||
 (SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='work_orders' AND column_name='work_order_code') || '|' ||
 (SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='work_orders' AND column_name='repair_evidence') || '|' ||
 (SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='app_notifications');
"@
$schemaCounts = (& docker compose exec -T database psql -U $dbUser -d $dbName -Atqc $schemaSql 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw "Could not query Module 06 schema in PostgreSQL. $schemaCounts" }
Assert-Equal 'Module 06 workflow schema' $schemaCounts '1|1|1|1'

$liveStatus = 0
for ($attempt = 1; $attempt -le 20; $attempt++) {
    try { $liveStatus = Get-HttpStatus 'http://localhost:4000/api/v1/health/live'; if ($liveStatus -eq 200) { break } } catch { }
    Start-Sleep -Seconds 2
}
Assert-Equal 'API liveness' "$liveStatus" '200'
$boardStatus = Get-HttpStatus 'http://localhost:4000/api/v1/workflows/board'
Assert-Equal 'Workflow board route is registered and requires auth' "$boardStatus" '401'
$slaStatus = Get-HttpStatus 'http://localhost:4000/api/v1/platform/sla-scan' 'POST'
Assert-Equal 'SLA scan route is registered and requires auth' "$slaStatus" '401'

Write-Host ''
Write-Host 'Module 06 verification checks passed.' -ForegroundColor Green
Write-Host 'This verifies route registration and schema, not end-to-end role-specific behavior. Run the manual role matrix in TESTING.md and rerun Modules 03-05 regression tests.'

