# Dashboard — Phase 3B

> **Status:** Complete — React + Vite + React Router + Recharts monitoring UI served by Nginx.

## Stack
- **Framework:** React 18 + Vite 5
- **Routing:** React Router v6
- **Charts:** Recharts
- **Styling:** Plain CSS (no external UI library)
- **Container:** Multi-stage `node:18-alpine` → `nginx:alpine` on host port `5173`

## Pages
1. **Sign In (`/login`)** — Admin API key login (stored in memory + `sessionStorage` only; sent via `x-api-key` header)
2. **Overview (`/`)** — 6 KPI cards, threat-level badge, traffic/blocked line chart (`1h` / `24h` / `7d`), 5 latest alerts
3. **Live Traffic (`/traffic`)** — Filterable, paginated request logs with Pause/Resume polling and color-coded status codes
4. **Alerts (`/alerts`)** — Filterable alerts table + detail panel (risk score vs threshold, 6 behavioral features, detection reasons)
5. **Admin (`/admin`)** — Blacklist/whitelist CRUD (with optional expiry & confirmation) and system health/config panel

## Build & Run
```powershell
# Build and start via Docker Compose
docker compose up -d --build --no-deps dashboard

# Local dev server (optional)
cd dashboard && npm install && npm run dev
```

Open http://localhost:5173 in your browser.
