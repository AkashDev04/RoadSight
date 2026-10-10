param([string]$BaseUrl = 'http://localhost:4000/api/v1')
$ErrorActionPreference = 'Stop'
$baseUrl = $BaseUrl

function Invoke-RoadSightRequest {
  param(
    [Parameter(Mandatory = $true)][string]$Method,
    [Parameter(Mandatory = $true)][string]$Path,
    [object]$Body = $null,
    [Microsoft.PowerShell.Commands.WebRequestSession]$Session = $null,
    [hashtable]$Headers = @{},
    [Parameter(Mandatory = $true)][int]$ExpectedStatus
  )

  $uri = "$baseUrl$Path"
  $params = @{ Uri = $uri; Method = $Method; Headers = $Headers; UseBasicParsing = $true; ErrorAction = 'Stop' }
  if ($null -ne $Session) { $params.WebSession = $Session }
  if ($null -ne $Body) {
    $params.ContentType = 'application/json'
    $params.Body = ($Body | ConvertTo-Json -Depth 10 -Compress)
  }

  $status = 0
  $content = ''
  try {
    $response = Invoke-WebRequest @params
    $status = [int]$response.StatusCode
    $content = [string]$response.Content
  } catch {
    $response = $_.Exception.Response
    if ($null -eq $response) { throw }
    $status = [int]$response.StatusCode
    try {
      $stream = $response.GetResponseStream()
      if ($stream) {
        $reader = New-Object System.IO.StreamReader($stream)
        $content = $reader.ReadToEnd()
        $reader.Dispose()
        $stream.Dispose()
      }
    } catch { $content = '' }
  }

  if ($status -ne $ExpectedStatus) {
    throw "Expected HTTP $ExpectedStatus for $Method $Path, received HTTP $status. Response: $content"
  }
  $parsed = $null
  if (-not [string]::IsNullOrWhiteSpace($content)) {
    try { $parsed = $content | ConvertFrom-Json } catch { $parsed = $content }
  }
  return [pscustomobject]@{ StatusCode = $status; Body = $parsed }
}

function Assert-True([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw "ASSERTION FAILED: $Message" }
  Write-Host "PASS  $Message" -ForegroundColor Green
}

Write-Host 'RoadSight Module 02 verification' -ForegroundColor Cyan
Write-Host 'This creates test organizations/accounts but does not delete existing data.'
$adminEmail = Read-Host 'Platform admin email'
$securePassword = Read-Host 'Platform admin password' -AsSecureString
$adminPassword = (New-Object System.Net.NetworkCredential('', $securePassword)).Password
$adminSession = New-Object Microsoft.PowerShell.Commands.WebRequestSession

$adminLogin = Invoke-RoadSightRequest -Method POST -Path '/auth/login' -Body @{ email = $adminEmail; password = $adminPassword } -Session $adminSession -ExpectedStatus 200
$adminToken = $adminLogin.Body.accessToken
Assert-True (-not [string]::IsNullOrWhiteSpace($adminToken)) 'Admin login returns an access token'
$adminHeaders = @{ Authorization = "Bearer $adminToken" }

Invoke-RoadSightRequest -Method GET -Path '/admin/users' -ExpectedStatus 401 | Out-Null
Write-Host 'PASS  Unauthenticated admin access is denied' -ForegroundColor Green

$suffix = [guid]::NewGuid().ToString('N').Substring(0, 10)
$orgA = (Invoke-RoadSightRequest -Method POST -Path '/admin/organizations' -Body @{ name = "RoadSight Test Municipality A $suffix"; organizationType = 'municipality' } -Headers $adminHeaders -ExpectedStatus 201).Body.organization
$orgB = (Invoke-RoadSightRequest -Method POST -Path '/admin/organizations' -Body @{ name = "RoadSight Test Municipality B $suffix"; organizationType = 'municipality' } -Headers $adminHeaders -ExpectedStatus 201).Body.organization
Assert-True ($orgA.id -and $orgB.id -and $orgA.id -ne $orgB.id) 'Platform admin creates separate organizations'

$authorityEmail = "authority-$suffix@example.test"
$authorityPassword = "RoadSight!A1$suffix"
$authorityCreated = Invoke-RoadSightRequest -Method POST -Path '/admin/users' -Body @{
  displayName = 'RoadSight Test Authority'; email = $authorityEmail; password = $authorityPassword
  role = 'authority'; organizationId = $orgA.id
} -Headers $adminHeaders -ExpectedStatus 201
Assert-True ($authorityCreated.Body.user.role -eq 'authority') 'Admin can provision an authority in a municipality'

$citizenEmail = "citizen-$suffix@example.test"
$citizenPassword = "RoadSight!C1$suffix"
$citizenSession = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$citizenCreated = Invoke-RoadSightRequest -Method POST -Path '/auth/register' -Body @{
  displayName = 'RoadSight Test Citizen'; email = $citizenEmail; password = $citizenPassword; role = 'platform_admin'
} -Session $citizenSession -ExpectedStatus 201
Assert-True ($citizenCreated.Body.user.role -eq 'citizen') 'Public signup ignores a submitted privileged role'
$citizenHeaders = @{ Authorization = "Bearer $($citizenCreated.Body.accessToken)" }
Invoke-RoadSightRequest -Method GET -Path '/admin/users' -Headers $citizenHeaders -ExpectedStatus 403 | Out-Null
Write-Host 'PASS  Citizen cannot access platform-admin endpoint' -ForegroundColor Green

$authoritySession = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$authorityLogin = Invoke-RoadSightRequest -Method POST -Path '/auth/login' -Body @{ email = $authorityEmail; password = $authorityPassword } -Session $authoritySession -ExpectedStatus 200
$authorityHeaders = @{ Authorization = "Bearer $($authorityLogin.Body.accessToken)" }
Invoke-RoadSightRequest -Method GET -Path '/auth/me' -Headers $authorityHeaders -ExpectedStatus 200 | Out-Null
Write-Host 'PASS  Valid bearer access token can access /auth/me' -ForegroundColor Green
Invoke-RoadSightRequest -Method GET -Path "/organizations/$($orgA.id)/members" -Headers $authorityHeaders -ExpectedStatus 200 | Out-Null
Write-Host 'PASS  Authority can access members of its own organization' -ForegroundColor Green
Invoke-RoadSightRequest -Method GET -Path "/organizations/$($orgB.id)/members" -Headers $authorityHeaders -ExpectedStatus 403 | Out-Null
Write-Host 'PASS  Authority is denied access to another organization' -ForegroundColor Green
Invoke-RoadSightRequest -Method GET -Path "/organizations/$($orgA.id)/members" -Headers $citizenHeaders -ExpectedStatus 403 | Out-Null
Write-Host 'PASS  Citizen is denied access to organization-member endpoint' -ForegroundColor Green

$authUri = [Uri]"$baseUrl/auth/refresh"
$oldCookie = $adminSession.Cookies.GetCookies($authUri) | Where-Object { $_.Name -eq 'roadsight_refresh' } | Select-Object -First 1
$oldToken = if ($oldCookie) { $oldCookie.Value } else { $null }
Assert-True (-not [string]::IsNullOrWhiteSpace($oldToken)) 'Admin login stores an HttpOnly refresh cookie'
Invoke-RoadSightRequest -Method POST -Path '/auth/refresh' -Session $adminSession -ExpectedStatus 200 | Out-Null
$newCookie = $adminSession.Cookies.GetCookies($authUri) | Where-Object { $_.Name -eq 'roadsight_refresh' } | Select-Object -First 1
$newToken = if ($newCookie) { $newCookie.Value } else { $null }
Assert-True ($newToken -and $newToken -ne $oldToken) 'Refresh rotates the opaque refresh token'
Invoke-RoadSightRequest -Method POST -Path '/auth/refresh' -Headers @{ Cookie = "roadsight_refresh=$oldToken" } -ExpectedStatus 401 | Out-Null
Write-Host 'PASS  Replaying a rotated refresh token is denied' -ForegroundColor Green
Invoke-RoadSightRequest -Method POST -Path '/auth/refresh' -Session $adminSession -ExpectedStatus 200 | Out-Null
$activeCookie = $adminSession.Cookies.GetCookies($authUri) | Where-Object { $_.Name -eq 'roadsight_refresh' } | Select-Object -First 1
$activeToken = if ($activeCookie) { $activeCookie.Value } else { $null }
Assert-True ($activeToken -and $activeToken -ne $newToken) 'The rotated refresh token can be used for a later refresh'
Invoke-RoadSightRequest -Method POST -Path '/auth/logout' -Session $adminSession -ExpectedStatus 204 | Out-Null
Invoke-RoadSightRequest -Method POST -Path '/auth/refresh' -Headers @{ Cookie = "roadsight_refresh=$activeToken" } -ExpectedStatus 401 | Out-Null
Write-Host 'PASS  Logout revokes the active refresh token' -ForegroundColor Green

$adminPassword = $null; $securePassword = $null
Write-Host ''
Write-Host 'ALL MODULE 02 SMOKE CHECKS PASSED' -ForegroundColor Green
Write-Host "Test artifacts created: org IDs $($orgA.id), $($orgB.id); authority $authorityEmail; citizen $citizenEmail"
