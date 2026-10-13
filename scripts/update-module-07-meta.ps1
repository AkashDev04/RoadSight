$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$apiPath = Join-Path $root 'services/api/src/routes/sightings.ts'
$appPath = Join-Path $root 'apps/web/src/App.tsx'
$cssPath = Join-Path $root 'apps/web/src/styles.css'
$composePath = Join-Path $root 'docker-compose.yml'
$indexPath = Join-Path $root 'services/api/src/index.ts'
$required = @(
    $apiPath, $appPath, $cssPath, $composePath, $indexPath,
    (Join-Path $root 'services/api/src/routes/workflows.ts'),
    (Join-Path $root 'apps/web/src/components/WorkflowsPanel.tsx'),
    (Join-Path $root 'services/api/migrations/005_authority_contractor_workflows.sql')
)
foreach ($path in $required) { if (-not (Test-Path -LiteralPath $path)) { throw "Expected Module 06 file not found: $path. No files changed." } }

# Prepare all edits in memory first. This script is intentionally idempotent and refuses
# to overwrite an unexpected integration instead of guessing at another project's structure.
$api = [System.IO.File]::ReadAllText($apiPath)
$workflowImport = 'import { registerWorkflowRoutes } from "./workflows.js";'
$driverImport = 'import { registerDriverRoutes } from "./driver.js";'
$workflowCall = '  registerWorkflowRoutes(app, pool, config.jwtSecret);'
$driverCall = '  registerDriverRoutes(app, pool, config.jwtSecret);'
if (-not $api.Contains($workflowImport) -or -not $api.Contains($workflowCall)) {
    throw 'Module 06 workflow routes are not registered in services/api/src/routes/sightings.ts. Run/repair Module 06 integration first. No files changed.'
}
if (-not $api.Contains($driverImport)) { $api = $api.Replace($workflowImport, $workflowImport + "`r`n" + $driverImport) }
if (-not $api.Contains($driverCall)) { $api = $api.Replace($workflowCall, $workflowCall + "`r`n" + $driverCall) }

$app = [System.IO.File]::ReadAllText($appPath)
$workflowComponentImport = 'import WorkflowsPanel from "./components/WorkflowsPanel";'
$driverComponentImport = 'import DriverMapPanel from "./components/DriverMapPanel";'
$workflowMount = '        <WorkflowsPanel accessToken={accessToken} />'
$driverMount = '        <DriverMapPanel accessToken={accessToken} />'
$workflowNav = '          <a className="nav-link" href="#workflows"><Workflow size={17} /> Workflows</a>'
$driverNav = '          <a className="nav-link" href="#driver-map"><MapPinned size={17} /> Driver map &amp; alerts</a>'
if (-not $app.Contains($workflowComponentImport) -or -not $app.Contains($workflowMount) -or -not $app.Contains($workflowNav)) {
    throw 'Could not find the expected Module 06 workflow import, mount, and navigation anchors in App.tsx. No files changed.'
}
if (-not $app.Contains($driverComponentImport)) { $app = $app.Replace($workflowComponentImport, $workflowComponentImport + "`r`n" + $driverComponentImport) }
if (-not $app.Contains($driverMount)) { $app = $app.Replace($workflowMount, $workflowMount + "`r`n" + $driverMount) }
if (-not $app.Contains($driverNav)) { $app = $app.Replace($workflowNav, $workflowNav + "`r`n" + $driverNav) }

$app = $app.Replace('<span className="module-chip">M06</span>', '<span className="module-chip">M07</span>')
$app = $app.Replace('<div className="build-title">Repair workflows</div>', '<div className="build-title">Driver map &amp; alerts</div>')
$app = $app.Replace('Module 06 of 08</span><span>75%', 'Module 07 of 08</span><span>87.5%')
$app = $app.Replace('MODULE 06 · AUTHORITY & REPAIR WORKFLOWS', 'MODULE 07 · DRIVER MAP & ALERTS')
$app = $app.Replace('© RoadSight · Module 06 Authority & Contractor Workflows', '© RoadSight · Module 07 Driver Map & Alerts')
$oldRoadmap = '  { number: "06", title: "Authority & contractor workflows", text: "Review incidents, assign contractors, collect repair evidence, verify completion, and record auditable SLA reminders.", status: "CURRENT" },'
$newRoadmap = '  { number: "06", title: "Authority & contractor workflows", text: "Review incidents, assign contractors, collect repair evidence, verify completion, and record auditable SLA reminders.", status: "COMPLETE" },' + "`r`n" + '  { number: "07", title: "Driver map & alerts", text: "Show reviewed hazards near a driver or planned route, with clear severity labels and repeat-alert suppression.", status: "CURRENT" },'
if ($app.Contains($oldRoadmap)) { $app = $app.Replace($oldRoadmap, $newRoadmap) }
elseif (-not $app.Contains('number: "07", title: "Driver map & alerts"')) { throw 'Could not find the Module 06 roadmap row in App.tsx. No files changed.' }

$css = [System.IO.File]::ReadAllText($cssPath)
$css = $css.Replace('.build-card .progress-fill{width:75%}', '.build-card .progress-fill{width:87.5%}')
$css = $css.Replace('.build-card .progress-fill{width:62.5%}', '.build-card .progress-fill{width:87.5%}')

$compose = [System.IO.File]::ReadAllText($composePath)
if (-not $compose.Contains('ROUTING_SERVICE_URL:')) {
    $pattern = '(?m)^(\s*ML_SERVICE_URL:\s*[^\r\n]+)$'
    if (-not [regex]::IsMatch($compose, $pattern)) { throw 'Could not find ML_SERVICE_URL in docker-compose.yml to add the optional routing provider setting. No files changed.' }
    $compose = [regex]::Replace($compose, $pattern, '$1' + "`r`n      ROUTING_SERVICE_URL: `${ROUTING_SERVICE_URL:-https://router.project-osrm.org}", 1)
}
if (-not $compose.Contains('VITE_MAP_TILE_BASE_URL:')) {
    $webPattern = '(?m)^(\s*VITE_API_PROXY_TARGET:\s*[^\r\n]+)$'
    if (-not [regex]::IsMatch($compose, $webPattern)) { throw 'Could not find VITE_API_PROXY_TARGET in docker-compose.yml to add optional map-tile settings. No files changed.' }
    $replacement = '$1' + "`r`n      VITE_MAP_TILE_BASE_URL: `${VITE_MAP_TILE_BASE_URL:-https://tile.openstreetmap.org}"
    $compose = [regex]::Replace($compose, $webPattern, $replacement, 1)
}
if (-not $compose.Contains('VITE_MAP_TILE_ATTRIBUTION:')) {
    $tileBasePattern = '(?m)^(\s*VITE_MAP_TILE_BASE_URL:\s*[^\r\n]+)$'
    if (-not [regex]::IsMatch($compose, $tileBasePattern)) { throw 'Map-tile base setting was not inserted as expected. No files changed.' }
    $replacement = '$1' + "`r`n      VITE_MAP_TILE_ATTRIBUTION: `${VITE_MAP_TILE_ATTRIBUTION:-© OpenStreetMap contributors}"
    $compose = [regex]::Replace($compose, $tileBasePattern, $replacement, 1)
}
if (-not $compose.Contains('VITE_MAP_ATTRIBUTION_URL:')) {
    $attributionPattern = '(?m)^(\s*VITE_MAP_TILE_ATTRIBUTION:\s*[^\r\n]+)$'
    if (-not [regex]::IsMatch($compose, $attributionPattern)) { throw 'Map-tile attribution setting was not inserted as expected. No files changed.' }
    $replacement = '$1' + "`r`n      VITE_MAP_ATTRIBUTION_URL: `${VITE_MAP_ATTRIBUTION_URL:-https://www.openstreetmap.org/copyright}"
    $compose = [regex]::Replace($compose, $attributionPattern, $replacement, 1)
}

$index = [System.IO.File]::ReadAllText($indexPath)
$index = [regex]::Replace($index, 'module:\s*"(?:04-location-evidence|05-duplicate-matching|06-authority-contractor-workflows|07-driver-map-alerts)"', 'module: "07-driver-map-alerts"')
if (-not $index.Contains('driverMap: "enabled_module_07"')) {
    if ($index.Contains('visualPerceptualHash: "not_implemented"')) {
        $index = $index.Replace('visualPerceptualHash: "not_implemented"', 'visualPerceptualHash: "not_implemented", driverMap: "enabled_module_07", routeAwareAlerts: "enabled", repeatAlertSuppression: "30_minutes"')
    } elseif ($index.Contains('spatialMatching: "planned_module_05"')) {
        $index = $index.Replace('spatialMatching: "planned_module_05"', 'spatialMatching: "enabled_module_05", canonicalIncidents: "enabled", duplicateMatching: "spatiotemporal_plus_exact_media_hash_and_detector_class_overlap", visualPerceptualHash: "not_implemented", driverMap: "enabled_module_07", routeAwareAlerts: "enabled", repeatAlertSuppression: "30_minutes"')
    } elseif ($index.Contains('spatialMatching: "enabled_module_05"')) {
        $index = $index.Replace('spatialMatching: "enabled_module_05"', 'spatialMatching: "enabled_module_05", driverMap: "enabled_module_07", routeAwareAlerts: "enabled", repeatAlertSuppression: "30_minutes"')
    } else {
        throw 'Could not find a known Module 05 feature-metadata anchor in services/api/src/index.ts. Review PATCH_MANIFEST.md; no files changed.'
    }
}

# All expected anchors were found. Back up changed integration files before writing anything.
$backupDir = Join-Path $env:TEMP ('RoadSight-Module07-Backups-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
foreach ($item in @(@{Path=$apiPath;Name='sightings.ts'}, @{Path=$appPath;Name='App.tsx'}, @{Path=$cssPath;Name='styles.css'}, @{Path=$composePath;Name='docker-compose.yml'}, @{Path=$indexPath;Name='index.ts'})) {
    Copy-Item -LiteralPath $item.Path -Destination (Join-Path $backupDir $item.Name)
}
$encoding = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($apiPath, $api, $encoding)
[System.IO.File]::WriteAllText($appPath, $app, $encoding)
[System.IO.File]::WriteAllText($cssPath, $css, $encoding)
[System.IO.File]::WriteAllText($composePath, $compose, $encoding)
[System.IO.File]::WriteAllText($indexPath, $index, $encoding)

Write-Host 'Module 07 API, dashboard, Compose routing config, and feature metadata integrated.' -ForegroundColor Green
Write-Host "Backups saved to: $backupDir"
Write-Host 'The script did not edit .env, ML files, best.pt, existing migrations, or PostgreSQL data.'
