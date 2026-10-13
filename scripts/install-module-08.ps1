[CmdletBinding()]
param(
    [string]$ProjectRoot = 'D:\Projects\RoadSight'
)
$ErrorActionPreference = 'Stop'
$rootPath = (Resolve-Path -LiteralPath $ProjectRoot -ErrorAction Stop).Path
$overlayRoot = Split-Path -Parent $PSScriptRoot
$patchRoot = Join-Path $overlayRoot 'patches'
$payloadRoot = Join-Path $overlayRoot 'payload'

# Hashes are from the exact source-only ZIP supplied for this Module 08 integration.
# A file matching neither its source hash nor the packaged replacement hash causes a safe abort.
$patches = @(
    @{ Relative='apps/web/src/App.tsx'; Expected='81aee62924d940aa9c826822f8fa3ad870b73d11ecee19b6e1bcb0d123522981' },
    @{ Relative='apps/web/src/components/DetectionPanel.tsx'; Expected='e147499b22c72bd46c78d64f6960be199aa25f2012cc79efbde76ac3a56f6bd8' },
    @{ Relative='apps/web/src/components/WorkflowsPanel.tsx'; Expected='13edcaa4555923101695758e0c2b393244187ac16b32711d77937683dc2bcd4c' },
    @{ Relative='apps/web/src/components/IncidentBoardPanel.tsx'; Expected='b79718d9765a44d11b8b504e433e05ad6b128a95ff16fd5326836ecf37b84162' },
    @{ Relative='apps/web/src/components/DriverMapPanel.tsx'; Expected='70d2e4fc6e927909b2e40903095e6d37e5c5e33919ef93168d12720c85182b35' },
    @{ Relative='apps/web/src/styles.css'; Expected='76e7c8e742067e3aa47200b223fb3761d5845dd894092efb814fc093d8d0b8db' },
    @{ Relative='services/api/src/routes/auth.ts'; Expected='f981ae79632cc256f3ef4edcfca15f720baece62b4298a2a1fc6ade4e883a28b' },
    @{ Relative='services/api/src/routes/sightings.ts'; Expected='7accfb24742bdb949fd43c94f94f7951707f8436cf9060fbfea493c6ebc0c479' },
    @{ Relative='services/api/src/index.ts'; Expected='6abb30083697ae0401e18b1064d848cbe3f998c5972bbe8267c3635ddf23c159' },
    @{ Relative='services/api/src/routes/detections.ts'; Expected='4d8779232410f5f1f266786930213f7d8a2c98f48327dd90872b01f866dc07bb' },
    @{ Relative='services/api/src/routes/incidents.ts'; Expected='5de84b738151bbfc3cc2e912b95071789f9d0f00822697ba4f8ff7b7b8c2d5f0' },
    @{ Relative='scripts/verify-yolov12-container.ps1'; Expected='d070eb714ebbbb7f992f4548428bd691eae99e2116312952b2f6c67b26ea82e5' }
)

$required = @(
    'docker-compose.yml', '.env.example', 'README.md', 'TESTING.md', 'MODULES.md', 'CHANGELOG.md', 'PATCH_MANIFEST.md',
    'services/api/src/routes/auth.ts', 'services/api/src/routes/sightings.ts', 'services/api/src/routes/detections.ts', 'services/api/src/routes/incidents.ts', 'services/api/src/routes/incidents.ts',
    'apps/web/src/components/WorkflowsPanel.tsx', 'apps/web/src/components/IncidentBoardPanel.tsx', 'apps/web/src/components/DriverMapPanel.tsx',
    'services/api/src/index.ts', 'apps/web/src/App.tsx', 'apps/web/src/components/DetectionPanel.tsx', 'apps/web/src/styles.css',
    'services/api/migrations/006_driver_map_alerts.sql', 'services/ml-service/Dockerfile',
    'services/ml-service/requirements.txt', 'services/ml-service/app/main.py', 'services/ml-service/app/inference.py'
)
foreach ($relative in $required) {
    if (-not (Test-Path -LiteralPath (Join-Path $rootPath $relative) -PathType Leaf)) {
        throw "Required source file is missing: $relative. No files changed. Confirm this is the uploaded Module 07 baseline."
    }
}
foreach ($relative in @('payload', 'patches')) {
    if (-not (Test-Path -LiteralPath (Join-Path $overlayRoot $relative))) { throw "Module 08 package is incomplete: $relative is missing." }
}

$copyPatches = @()
foreach ($patch in $patches) {
    $target = Join-Path $rootPath $patch.Relative
    $replacement = Join-Path $patchRoot $patch.Relative
    if (-not (Test-Path -LiteralPath $replacement -PathType Leaf)) { throw "Replacement file missing from package: $($patch.Relative)" }
    $currentHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
    $replacementHash = (Get-FileHash -LiteralPath $replacement -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($currentHash -eq $replacementHash) {
        Write-Host "Already integrated: $($patch.Relative)" -ForegroundColor DarkGreen
        continue
    }
    if ($currentHash -ne $patch.Expected) {
        throw "Safety stop: $($patch.Relative) differs from both the supplied baseline and Module 08 replacement. No files have been changed. Back up and reconcile this file before retrying."
    }
    $copyPatches += $patch
}

$newFiles = @()
Get-ChildItem -LiteralPath $payloadRoot -File -Recurse | ForEach-Object {
    $relative = $_.FullName.Substring($payloadRoot.Length).TrimStart([char[]]@('\','/'))
    $target = Join-Path $rootPath $relative
    if (Test-Path -LiteralPath $target -PathType Leaf) {
        $existingHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
        $payloadHash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
        if ($existingHash -ne $payloadHash) {
            throw "Safety stop: new Module 08 path already exists with different contents: $relative. No files have been changed."
        }
    } else {
        $newFiles += @{ Source=$_.FullName; Relative=$relative }
    }
}

$docMarkers = @{
    'README.md' = '<!-- RoadSight Module 08 integration -->'
    'TESTING.md' = '<!-- RoadSight Module 08 testing -->'
    'MODULES.md' = '<!-- RoadSight Module 08 roadmap -->'
    'CHANGELOG.md' = '<!-- RoadSight Module 08 changelog -->'
    'PATCH_MANIFEST.md' = '<!-- RoadSight Module 08 patch manifest -->'
}
$docBlocks = @{
    'README.md' = @'
<!-- RoadSight Module 08 integration -->
## Module 08 — Final integration

Module 08 adds bounded browser live-camera inference, image/video bounding-box overlays, role-aware navigation, platform-admin organization/user provisioning UI, and human-reviewed recurrence candidates. Read `docs/module-08/README.md` for installation, privacy behavior, API details and limitations.
'@
    'TESTING.md' = @'
<!-- RoadSight Module 08 testing -->
## Module 08 — Final integration

Run `.\scripts\verify-module-08.ps1`, `docker compose exec -T api npm test`, `docker compose exec -T api npm run typecheck`, `docker compose exec -T web npm run typecheck`, and `docker compose exec -T web npm run build`. Then follow `docs/module-08/TESTING.md` for live camera, sampled-video overlay, recurrence-review, role authorization and browser tests. Migration checks do not replace manual workflow testing.
'@
    'MODULES.md' = @'
<!-- RoadSight Module 08 roadmap -->
## Module 08 — Final integration

Scope: live-camera inference, evidence-aligned overlays, role-specific workspaces, recurrence review and operational hardening. The source patch is packaged; local database/container and browser verification are still required.
'@
    'CHANGELOG.md' = @'
<!-- RoadSight Module 08 changelog -->
## Module 08 — Final integration

- Added authenticated, rate-limited live-camera frame inference without changing the YOLOv12 ML container.
- Added image and sampled-video detection overlays and role-aware dashboard navigation.
- Added a 72-hour/50-metre recurrence candidate scan requiring authorized human review.
- Added platform-admin organization listing/provisioning UI and corrected YOLO preflight media-path argument handling.
- Added migration 007 and Windows PowerShell-compatible verification.
'@
    'PATCH_MANIFEST.md' = @'
<!-- RoadSight Module 08 patch manifest -->
## Module 08 additions

New payload: `DetectionOverlay.tsx`, `LiveCameraPanel.tsx`, `RecurrenceReviewPanel.tsx`, `AdminOperationsPanel.tsx`, recurrence domain/route/migration/tests, Module 08 verification, and `docs/module-08/*`.

Guarded replacements: App navigation/workspace mounts, DetectionPanel upload/camera/overlay integration, CSS, API admin organization listing, sightings route registration, API feature metadata, camera-frame rate-limited route, and YOLO preflight quoting. `scripts/install-module-08.ps1` checks exact source hashes and aborts on unrecognized changes before writing.
'@
}
foreach ($doc in $docMarkers.Keys) {
    $target = Join-Path $rootPath $doc
    if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Required documentation file missing: $doc. No files changed." }
}

# Capture protected file hashes before any write.
$protected = @('.env','services/ml-service/models/best.pt','services/ml-service/Dockerfile','services/ml-service/requirements.txt','services/ml-service/app/main.py','services/ml-service/app/inference.py')
$protectedHashes = @{}
foreach ($relative in $protected) {
    $path = Join-Path $rootPath $relative
    if (Test-Path -LiteralPath $path -PathType Leaf) {
        $protectedHashes[$relative] = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    }
}
$backupDir = Join-Path $env:TEMP ('RoadSight-Module08-Backups-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
foreach ($patch in $copyPatches) {
    $target = Join-Path $rootPath $patch.Relative
    $backup = Join-Path $backupDir $patch.Relative
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backup) | Out-Null
    Copy-Item -LiteralPath $target -Destination $backup
}
foreach ($doc in $docMarkers.Keys) {
    $target = Join-Path $rootPath $doc
    $backup = Join-Path $backupDir $doc
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backup) | Out-Null
    Copy-Item -LiteralPath $target -Destination $backup
}

$encoding = New-Object System.Text.UTF8Encoding($false)
foreach ($patch in $copyPatches) {
    $target = Join-Path $rootPath $patch.Relative
    $replacement = Join-Path $patchRoot $patch.Relative
    Copy-Item -LiteralPath $replacement -Destination $target -Force
}
foreach ($item in $newFiles) {
    $target = Join-Path $rootPath $item.Relative
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
    Copy-Item -LiteralPath $item.Source -Destination $target
}
foreach ($doc in $docMarkers.Keys) {
    $target = Join-Path $rootPath $doc
    $current = [System.IO.File]::ReadAllText($target)
    if (-not $current.Contains($docMarkers[$doc])) {
        [System.IO.File]::WriteAllText($target, $current.TrimEnd() + "`r`n`r`n" + $docBlocks[$doc].Trim() + "`r`n", $encoding)
    }
}

foreach ($relative in $protectedHashes.Keys) {
    $path = Join-Path $rootPath $relative
    $after = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    if ($after -ne $protectedHashes[$relative]) {
        throw "Protected file unexpectedly changed: $relative. Restore from backup: $backupDir"
    }
}
Write-Host ''
Write-Host 'Module 08 source integration completed.' -ForegroundColor Green
Write-Host "Project root: $rootPath"
Write-Host "Backups: $backupDir"
Write-Host 'Protected .env/model/ML files were hash-checked and not modified.'
Write-Host 'No existing migration was edited; migration 007 is additive.'
Write-Host 'Next: run docker compose config --quiet, then build api and web only.'
