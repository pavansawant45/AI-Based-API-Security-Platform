# ============================================================
# test-admin.ps1 - Smoke-test script for Phase 3 Step A Admin API
# ============================================================
# Usage (from project root in PowerShell):
#   .\scripts\test-admin.ps1
#
# Optional parameters:
#   .\scripts\test-admin.ps1 -GatewayUrl http://localhost:3000 -DashboardOrigin http://localhost:5173
# ============================================================

param(
  [string]$GatewayUrl = "http://localhost:3000",
  [string]$DashboardOrigin = "http://localhost:5173"
)

[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
$OutputEncoding = [Console]::OutputEncoding

function Section($title) {
  Write-Host ""
  Write-Host "=== $title ===" -ForegroundColor Cyan
}

function Get-JwtToken($username, $role) {
  $body = @{ username = $username; role = $role } | ConvertTo-Json -Compress
  $resp = $body | curl.exe -s -X POST "$GatewayUrl/auth/token" `
    -H "Content-Type: application/json" `
    --data-binary '@-'
  return ($resp | ConvertFrom-Json).token
}

Write-Host "Generating user and admin JWT tokens..." -ForegroundColor Yellow
$userToken = Get-JwtToken "test-user" "user"
$adminToken = Get-JwtToken "test-admin" "admin"

if (-not $adminToken) {
  Write-Host "ERROR: Could not obtain admin JWT from $GatewayUrl/auth/token" -ForegroundColor Red
  exit 1
}

# -- 1. Auth & RBAC enforcement ------------------------------
Section "1. Auth check: no token -> expect 401"
curl.exe -s -w "`nHTTP Status: %{http_code}`n" "$GatewayUrl/admin/system"

Section "2. RBAC check: user token -> expect 403"
curl.exe -s -w "`nHTTP Status: %{http_code}`n" "$GatewayUrl/admin/system" `
  -H "Authorization: Bearer $userToken"

# -- 2. CORS preflight check ---------------------------------
Section "3. CORS preflight for DASHBOARD_ORIGIN ($DashboardOrigin)"
curl.exe -s -i -X OPTIONS "$GatewayUrl/admin/stats/overview" `
  -H "Origin: $DashboardOrigin" `
  -H "Access-Control-Request-Method: GET" `
  -H "Access-Control-Request-Headers: Authorization" | Select-Object -First 15

# -- 3. Stats overview ---------------------------------------
Section "4. GET /admin/stats/overview?range=24h"
curl.exe -s -w "`nHTTP Status: %{http_code}`n" `
  "$GatewayUrl/admin/stats/overview?range=24h" `
  -H "Authorization: Bearer $adminToken"

# -- 4. Stats timeseries -------------------------------------
Section "5. GET /admin/stats/timeseries?range=1h&bucket=5m"
curl.exe -s -w "`nHTTP Status: %{http_code}`n" `
  "$GatewayUrl/admin/stats/timeseries?range=1h&bucket=5m" `
  -H "Authorization: Bearer $adminToken"

# -- 5. Traffic logs (paginated + filtered) ------------------
Section "6. GET /admin/traffic?page=1&limit=5"
curl.exe -s -w "`nHTTP Status: %{http_code}`n" `
  "$GatewayUrl/admin/traffic?page=1&limit=5" `
  -H "Authorization: Bearer $adminToken"

Section "7. GET /admin/traffic?status=200&endpoint=/api/users&limit=5"
curl.exe -s -w "`nHTTP Status: %{http_code}`n" `
  "$GatewayUrl/admin/traffic?status=200&endpoint=/api/users&limit=5" `
  -H "Authorization: Bearer $adminToken"

# -- 6. Alerts list + detail ---------------------------------
Section "8. GET /admin/alerts?minScore=0.5&page=1&limit=5"
$alertsRaw = curl.exe -s "$GatewayUrl/admin/alerts?minScore=0.5&page=1&limit=5" `
  -H "Authorization: Bearer $adminToken"
Write-Host $alertsRaw

$alertsJson = $alertsRaw | ConvertFrom-Json
if ($alertsJson.data -and $alertsJson.data.Count -gt 0) {
  $alertId = $alertsJson.data[0]._id
  Section "9. GET /admin/alerts/$alertId"
  curl.exe -s -w "`nHTTP Status: %{http_code}`n" `
    "$GatewayUrl/admin/alerts/$alertId" `
    -H "Authorization: Bearer $adminToken"
} else {
  Section "9. GET /admin/alerts/:id (skipped - no alerts in DB yet)"
}

# -- 7. Blacklist CRUD ---------------------------------------
$testBlIp = "198.51.100.42"
$futureIso = (Get-Date).ToUniversalTime().AddHours(1).ToString("yyyy-MM-ddTHH:mm:ssZ")

Section "10. POST /admin/blacklist (add $testBlIp with expiry)"
$blBody = @{
  ip        = $testBlIp
  reason    = "Admin API smoke test"
  expiresAt = $futureIso
} | ConvertTo-Json -Compress
$blBody | curl.exe -s -w "`nHTTP Status: %{http_code}`n" -X POST "$GatewayUrl/admin/blacklist" `
  -H "Authorization: Bearer $adminToken" `
  -H "Content-Type: application/json" `
  --data-binary '@-'

Section "11. GET /admin/blacklist"
curl.exe -s -w "`nHTTP Status: %{http_code}`n" "$GatewayUrl/admin/blacklist" `
  -H "Authorization: Bearer $adminToken"

Section "12. DELETE /admin/blacklist/$testBlIp"
curl.exe -s -w "`nHTTP Status: %{http_code}`n" -X DELETE "$GatewayUrl/admin/blacklist/$testBlIp" `
  -H "Authorization: Bearer $adminToken"

# -- 8. Whitelist CRUD ---------------------------------------
$testWlIp = "203.0.113.10"

Section "13. POST /admin/whitelist (add $testWlIp with expiry)"
$wlBody = @{
  ip        = $testWlIp
  reason    = "Admin API smoke test"
  expiresAt = $futureIso
} | ConvertTo-Json -Compress
$wlBody | curl.exe -s -w "`nHTTP Status: %{http_code}`n" -X POST "$GatewayUrl/admin/whitelist" `
  -H "Authorization: Bearer $adminToken" `
  -H "Content-Type: application/json" `
  --data-binary '@-'

Section "14. GET /admin/whitelist"
curl.exe -s -w "`nHTTP Status: %{http_code}`n" "$GatewayUrl/admin/whitelist" `
  -H "Authorization: Bearer $adminToken"

Section "15. DELETE /admin/whitelist/$testWlIp"
curl.exe -s -w "`nHTTP Status: %{http_code}`n" -X DELETE "$GatewayUrl/admin/whitelist/$testWlIp" `
  -H "Authorization: Bearer $adminToken"

# -- 9. System status ----------------------------------------
Section "16. GET /admin/system"
curl.exe -s -w "`nHTTP Status: %{http_code}`n" "$GatewayUrl/admin/system" `
  -H "Authorization: Bearer $adminToken"

# -- 10. API key auth check ----------------------------------
Section "17. GET /admin/system via admin x-api-key"
curl.exe -s -w "`nHTTP Status: %{http_code}`n" "$GatewayUrl/admin/system" `
  -H "x-api-key: admin-api-key-001"

Write-Host ""
Write-Host "Admin API smoke test complete." -ForegroundColor Green
