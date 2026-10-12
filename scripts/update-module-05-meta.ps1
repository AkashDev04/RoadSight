$ErrorActionPreference = 'Stop'
$path = Join-Path (Get-Location) 'services/api/src/index.ts'
if (-not (Test-Path -LiteralPath $path)) { throw "Could not find $path. Run this script from the D:\RoadSight project root." }

# Narrow text edits only: preserve the user's existing imports, retryStrategy typing,
# connection configuration and all environment-specific changes in index.ts.
$text = [System.IO.File]::ReadAllText($path)
$original = $text
$text = $text.Replace('module: "04-location-evidence"', 'module: "05-duplicate-matching"')
$text = $text.Replace('listening on :${PORT} (Module 04)', 'listening on :${PORT} (Module 05)')
$oldFeature = 'spatialMatching: "planned_module_05"'
$newFeature = 'spatialMatching: "enabled_module_05", canonicalIncidents: "enabled", duplicateMatching: "spatiotemporal_plus_exact_media_hash_and_detector_class_overlap", visualPerceptualHash: "not_implemented"'
if ($text.Contains($oldFeature)) {
    $text = $text.Replace($oldFeature, $newFeature)
} elseif ($text.Contains('spatialMatching: "enabled_module_05"') -and -not $text.Contains('canonicalIncidents: "enabled"')) {
    # Also upgrade a partially updated metadata object without replacing index.ts.
    $text = $text.Replace('spatialMatching: "enabled_module_05"', $newFeature)
} elseif (-not $text.Contains('canonicalIncidents: "enabled"')) {
    throw 'Could not find the expected Module 04 spatialMatching metadata. No changes were written; review services/api/src/index.ts manually.'
}

if ($text -ne $original) {
    $backup = Join-Path $env:TEMP ("roadsight-index-before-m05-" + [guid]::NewGuid().ToString('N') + '.bak')
    $encoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
    [System.IO.File]::WriteAllText($backup, $original, $encoding)
    [System.IO.File]::WriteAllText($path, $text, $encoding)
    Write-Host "Updated Module 05 metadata. Original index.ts backup: $backup" -ForegroundColor Green
} else {
    Write-Host 'Module 05 metadata already current; no file changes needed.' -ForegroundColor Green
}
