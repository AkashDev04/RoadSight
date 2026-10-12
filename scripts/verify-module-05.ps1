$ErrorActionPreference = 'Stop'
$BaseUrl = 'http://localhost:4000'

function Assert-True([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
    Write-Host "PASS $Message" -ForegroundColor Green
}

Write-Host 'RoadSight Module 05 verification' -ForegroundColor Cyan

try {
    $live = Invoke-RestMethod "$BaseUrl/api/v1/health/live" -TimeoutSec 8
    Assert-True ($live.status -eq 'alive') 'API liveness'
} catch { throw "API liveness failed. Check 'docker compose logs --tail=120 api'. $($_.Exception.Message)" }

try {
    $null = Invoke-RestMethod "$BaseUrl/api/v1/incidents?limit=1" -TimeoutSec 8
    throw 'Unauthenticated incidents listing unexpectedly succeeded.'
} catch {
    $statusCode = 0
    if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
        try { $statusCode = [int]$_.Exception.Response.StatusCode } catch { $statusCode = [int]$_.Exception.Response.StatusCode.value__ }
    }
    Assert-True ($statusCode -eq 401) 'incidents catalogue requires authentication'
}

$sql = "SELECT COUNT(*) FROM schema_migrations WHERE version = '004_canonical_incident_matching.sql';"
try {
    $migrationCount = (($sql | docker compose exec -T database sh -lc 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At') -join '').Trim()
    Assert-True ($migrationCount -eq '1') 'migration 004 recorded by PostgreSQL'
} catch { throw "Could not verify migration 004 in PostgreSQL directly. Run 'docker compose ps -a' and inspect database/API logs. $($_.Exception.Message)" }

$sql = "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sightings' AND column_name IN ('match_status','match_reason','matching_confidence','match_details');"
$columnCount = (($sql | docker compose exec -T database sh -lc 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At') -join '').Trim()
Assert-True ($columnCount -eq '4') 'matching columns exist in sightings table'

Write-Host ''
Write-Host 'Run the API tests and strict typecheck:' -ForegroundColor Cyan
Write-Host '  docker compose exec -T api npm test'
Write-Host '  docker compose exec -T api npm run typecheck'
Write-Host ''
Write-Host 'Then test a real saved sighting from the dashboard. The response should include matching.kind and sighting.match_status.' -ForegroundColor Yellow

$sql = "SELECT COUNT(*) FROM pg_constraint WHERE conname = 'road_incidents_severity_m05_ck' AND pg_get_constraintdef(oid) ILIKE '%unknown%';"
$severityConstraintCount = (($sql | docker compose exec -T database sh -lc 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At') -join '').Trim()
Assert-True ($severityConstraintCount -eq '1') 'canonical candidates may use unknown severity until reviewed'
