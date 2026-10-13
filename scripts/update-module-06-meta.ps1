$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
if (-not (Test-Path (Join-Path $root 'services/api/src/routes/sightings.ts')) -or -not (Test-Path (Join-Path $root 'apps/web/src/App.tsx'))) {
    throw 'Run this script from your existing D:\RoadSight project root after merging the Module 06 overlay.'
}
$apiPath = Join-Path $root 'services/api/src/routes/sightings.ts'
$appPath = Join-Path $root 'apps/web/src/App.tsx'
$cssPath = Join-Path $root 'apps/web/src/styles.css'
$backupDir = Join-Path $env:TEMP ('RoadSight-Module06-Backups-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
Copy-Item $apiPath (Join-Path $backupDir 'sightings.ts')
Copy-Item $appPath (Join-Path $backupDir 'App.tsx')
if (Test-Path $cssPath) { Copy-Item $cssPath (Join-Path $backupDir 'styles.css') }

$api = [System.IO.File]::ReadAllText($apiPath)
$import = 'import { registerWorkflowRoutes } from "./workflows.js";'
$call = '  registerWorkflowRoutes(app, pool, config.jwtSecret);'
if (-not $api.Contains($import)) {
    $anchorImport = 'import { registerIncidentRoutes } from "./incidents.js";'
    if (-not $api.Contains($anchorImport)) { throw 'Could not find the Module 05 incident-route import in sightings.ts; no API file was changed.' }
    $api = $api.Replace($anchorImport, $anchorImport + "`r`n" + $import)
}
if (-not $api.Contains($call)) {
    $anchorCall = '  registerIncidentRoutes(app, pool, config.jwtSecret);'
    if (-not $api.Contains($anchorCall)) { throw 'Could not find the Module 05 route registration point in sightings.ts; no API route call was inserted.' }
    $api = $api.Replace($anchorCall, $anchorCall + "`r`n" + $call)
}
[System.IO.File]::WriteAllText($apiPath, $api, (New-Object System.Text.UTF8Encoding($false)))

$app = [System.IO.File]::ReadAllText($appPath)
$componentImport = 'import WorkflowsPanel from "./components/WorkflowsPanel";'
if (-not $app.Contains($componentImport)) {
    $anchor = 'import IncidentBoardPanel from "./components/IncidentBoardPanel";'
    if (-not $app.Contains($anchor)) { throw 'Could not find the Module 05 incident board import in App.tsx. The API registration is applied; restore the App.tsx backup and report this message if necessary.' }
    $app = $app.Replace($anchor, $anchor + "`r`n" + $componentImport)
}
$mount = '        <WorkflowsPanel accessToken={accessToken} />'
if (-not $app.Contains($mount)) {
    $anchorMount = '        <IncidentBoardPanel accessToken={accessToken} />'
    if (-not $app.Contains($anchorMount)) { throw 'Could not find the Module 05 incident board mount in App.tsx. Restore from backup or compare the current App.tsx with the Module 05 version.' }
    $app = $app.Replace($anchorMount, $anchorMount + "`r`n" + $mount)
}
# Keep the dashboard's module badge, roadmap and labels aligned with the new feature set.
$replacements = @(
    @('<span className="module-chip">M05</span>', '<span className="module-chip">M06</span>'),
    @('<div className="build-title">Duplicate matching</div>', '<div className="build-title">Repair workflows</div>'),
    @('Module 05 of 08</span><span>62.5%', 'Module 06 of 08</span><span>75%'),
    @('MODULE 05 · DUPLICATE MATCHING', 'MODULE 06 · AUTHORITY & REPAIR WORKFLOWS'),
    @('© RoadSight · Module 05 Duplicate Matching', '© RoadSight · Module 06 Authority & Contractor Workflows')
)
foreach ($pair in $replacements) { $app = $app.Replace($pair[0], $pair[1]) }
$navAnchor = '          <a className="nav-link" href="#incidents"><MapPinned size={17} /> Incidents</a>'
$navLink = '          <a className="nav-link" href="#workflows"><Workflow size={17} /> Workflows</a>'
if (-not $app.Contains($navLink)) {
    if (-not $app.Contains($navAnchor)) { throw 'Could not find the Incidents navigation anchor in App.tsx.' }
    $app = $app.Replace($navAnchor, $navAnchor + "`r`n" + $navLink)
}
$oldRoadmap = '  { number: "05", title: "Duplicate matching", text: "Conservatively link nearby repeated evidence to canonical incident candidates; ambiguous matches stay unlinked for review.", status: "CURRENT" },'
$newRoadmap = '  { number: "05", title: "Duplicate matching", text: "Conservatively link nearby repeated evidence to canonical incident candidates; ambiguous matches stay unlinked for review.", status: "COMPLETE" },' + "`r`n" + '  { number: "06", title: "Authority & contractor workflows", text: "Review incidents, assign contractors, collect repair evidence, verify completion, and record auditable SLA reminders.", status: "CURRENT" },'
if ($app.Contains($oldRoadmap)) { $app = $app.Replace($oldRoadmap, $newRoadmap) }
[System.IO.File]::WriteAllText($appPath, $app, (New-Object System.Text.UTF8Encoding($false)))

if (Test-Path $cssPath) {
    $css = [System.IO.File]::ReadAllText($cssPath)
    $css = $css.Replace('.build-card .progress-fill{width:62.5%}', '.build-card .progress-fill{width:75%}')
    [System.IO.File]::WriteAllText($cssPath, $css, (New-Object System.Text.UTF8Encoding($false)))
}

Write-Host 'Module 06 route and dashboard integration applied.' -ForegroundColor Green
Write-Host "Backups saved to: $backupDir"
Write-Host 'The script did not edit services/api/src/index.ts, ioredis configuration, ML files, .env, or database data.'
