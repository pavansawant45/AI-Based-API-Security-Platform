# demo.ps1 - AI-Based API Security Platform live demo
# Run from the project folder:   . .\demo.ps1

[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
$OutputEncoding = [Console]::OutputEncoding
Clear-Host

function Step($t) {
  Write-Host ""
  Write-Host "=== $t ===" -ForegroundColor Cyan
  Read-Host "Press Enter" | Out-Null
}

function Clean($s) {
  (($s -replace '[^\x20-\x7E]', '') -replace '^api-security-gateway\s*\|\s*', '' -replace '\s{2,}', ' ').Trim()
}

function NewToken($user, $role) {
  $body = '{\"username\": \"' + $user + '\", \"role\": \"' + $role + '\"}'
  (curl.exe -s -X POST http://localhost:3000/auth/token -H "Content-Type: application/json" -d $body | ConvertFrom-Json).token
}

function Score($name, $f) {
  $r = Invoke-RestMethod -Uri http://localhost:8001/score -Method Post -ContentType "application/json" -Body ($f | ConvertTo-Json)
  $verdict = if ($r.risk_score -ge 0.7) { "BLOCK" } else { "allow" }
  "{0,-20} risk score {1,-7} -> {2}" -f $name, $r.risk_score, $verdict
}

# ---------- preparation (before the audience watches) ----------
Write-Host "Preparing a clean state..." -ForegroundColor Yellow
try {
  $h = Invoke-RestMethod http://localhost:8001/health
  if (-not $h.model_loaded) { Write-Host "WARNING: AI model is not loaded" -ForegroundColor Red }
} catch {
  Write-Host "WARNING: AI engine is not reachable" -ForegroundColor Red
}
docker compose exec redis redis-cli FLUSHALL 2>$null | Out-Null
docker compose exec mongodb mongosh --quiet --eval "db.getSiblingDB('api_security_platform').request_logs.deleteMany({})" 2>$null | Out-Null
$token = NewToken "demo" "user"
$admin = NewToken "boss" "admin"
curl.exe -s -o NUL http://localhost:3000/api/users -H "Authorization: Bearer $token"

# ---------- demo ----------
Step "1. Six services running"
docker compose ps --format "table {{.Name}}\t{{.Status}}" 2>$null

Step "2. Health of gateway and AI engine"
curl.exe -s http://localhost:3000/health; Write-Host ""
curl.exe -s http://localhost:8001/health; Write-Host ""

Step "3. No credentials -> rejected"
curl.exe -s -w "`nStatus: %{http_code}`n" http://localhost:3000/api/users

Step "4. Valid token -> allowed"
$r = curl.exe -s http://localhost:3000/api/users -H "Authorization: Bearer $token" | ConvertFrom-Json
Write-Host "Status 200 - success: $($r.success), users returned: $($r.count)"
$r.data | Select-Object id, name, role, department | Format-Table -AutoSize | Out-String | Write-Host

Step "5. Normal user on admin-only route -> role check blocks"
curl.exe -s -w "`nStatus: %{http_code}`n" http://localhost:3000/api/orders -H "Authorization: Bearer $token"

Step "6. Admin token on the same route -> allowed"
curl.exe -s -o NUL -w "Admin on /api/orders: %{http_code}`n" http://localhost:3000/api/orders -H "Authorization: Bearer $admin"

Step "7. What the AI model says about different behaviours"
Score "Normal browsing"   @{requests_per_minute=15;   unique_endpoints_accessed_last_5min=3;  failed_auth_count_last_5min=0;  avg_payload_size_bytes=0;   time_since_last_request_ms=5000; is_sequential_id_pattern=0}
Score "Request flood"     @{requests_per_minute=1200; unique_endpoints_accessed_last_5min=2;  failed_auth_count_last_5min=0;  avg_payload_size_bytes=80;  time_since_last_request_ms=15;   is_sequential_id_pattern=0}
Score "Password guessing" @{requests_per_minute=100;  unique_endpoints_accessed_last_5min=1;  failed_auth_count_last_5min=50; avg_payload_size_bytes=180; time_since_last_request_ms=400;  is_sequential_id_pattern=0}
Score "Bot scraping"      @{requests_per_minute=200;  unique_endpoints_accessed_last_5min=30; failed_auth_count_last_5min=0;  avg_payload_size_bytes=150; time_since_last_request_ms=100;  is_sequential_id_pattern=0}
Score "ID guessing"       @{requests_per_minute=30;   unique_endpoints_accessed_last_5min=15; failed_auth_count_last_5min=10; avg_payload_size_bytes=250; time_since_last_request_ms=700;  is_sequential_id_pattern=1}

Step "8. Attack through the gateway: guessing user IDs 1, 2, 3, 4"
1..4 | ForEach-Object {
  curl.exe -s -o NUL -w "id=$_ : %{http_code}`n" "http://localhost:3000/api/users/$_" -H "Authorization: Bearer $token"
}

Step "9. The model's scores in the gateway log"
docker compose logs gateway --tail 60 2>$null |
  Select-String "\[AI\].*users/" |
  Select-Object -Last 6 |
  ForEach-Object { Clean $_.Line }

Step "10. The blocked request was saved as a security alert"
docker compose exec mongodb mongosh --quiet --eval "db.getSiblingDB('api_security_platform').security_alerts.find({}, {_id:0, ip:1, endpoint:1, riskScore:1, riskThreshold:1, features:1}).sort({_id:-1}).limit(1).pretty()" 2>$null

# ---------- optional resilience demo ----------
Write-Host ""
Write-Host "=== 11 (optional). What if the AI service is down? ===" -ForegroundColor Cyan
$ans = Read-Host "Run this optional part? (y/n)"
if ($ans -eq "y") {
  docker compose stop ai-engine 2>$null | Out-Null
  $t2 = NewToken "resil" "user"
  curl.exe -s -o NUL -w "Request with the AI engine stopped: %{http_code}`n" http://localhost:3000/api/users -H "Authorization: Bearer $t2"
  docker compose logs gateway --tail 8 2>$null | Select-String "ircuit" | Select-Object -Last 1 | ForEach-Object { Clean $_.Line }
  Write-Host "Restarting the AI engine..." -ForegroundColor Yellow
  docker compose start ai-engine 2>$null | Out-Null
  for ($k = 0; $k -lt 30; $k++) {
    Start-Sleep -Seconds 3
    try {
      $h = Invoke-RestMethod http://localhost:8001/health
      if ($h.model_loaded) { Write-Host "AI engine is back, model loaded." -ForegroundColor Green; break }
    } catch { }
  }
}
Write-Host ""
Write-Host "Demo finished." -ForegroundColor Green