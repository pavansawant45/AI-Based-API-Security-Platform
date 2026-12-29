# 🛡️ AI-Based API Security Platform

An intelligent API gateway that sits between clients and backend services, providing real-time security through authentication, rate limiting, IP filtering, and behavioral analysis.

> **Current Phase:** Phase 3B — React Dashboard Complete (see [PRD](docs/PRD.md) for full project scope)

---

## Architecture

```
Client Request
      │
      ▼
┌─────────────────────────────────────────────┐
│           API Security Gateway (:3000)       │
│                                              │
│  1. Request Logger    → MongoDB              │
│  2. IP Filter         → Blacklist/Whitelist  │
│  3. Rate Limiter      → Redis (100 req/min)  │
│  4. Authenticate      → JWT / API Key        │
│  5. AI Threat Check   → [Phase 2 placeholder]│
│  6. RBAC              → Role-based routing   │
│                                              │
└──────────┬────────────────────┬──────────────┘
           │                    │
           ▼                    ▼
   ┌──────────────┐    ┌──────────────┐
   │ User Service  │    │ Order Service │
   │   (:4001)     │    │   (:4002)     │
   │               │    │  (admin-only) │
   │ GET /api/users│    │ GET /api/     │
   │ GET /api/     │    │     orders    │
   │   users/:id   │    │               │
   └──────────────┘    └──────────────┘

   ┌──────────┐    ┌──────────┐
   │  Redis   │    │ MongoDB  │
   │ (:6379)  │    │ (:27017) │
   └──────────┘    └──────────┘
```

---

## Project Structure

```
API_Security_Platform/
├── docker-compose.yml          # Orchestrates all 5 services
├── .env                        # Environment configuration (secrets, ports)
├── .env.example                # Template for .env
├── .gitignore
├── README.md
│
├── gateway/                    # Core API Security Gateway
│   ├── Dockerfile
│   ├── package.json
│   └── src/
│       ├── index.js            # Main Express app & middleware chain
│       ├── config/
│       │   ├── index.js        # Centralized env-based config
│       │   ├── db.js           # MongoDB connection (Mongoose)
│       │   └── redis.js        # Redis connection (ioredis)
│       ├── middleware/
│       │   ├── requestLogger.js  # Logs every request to MongoDB
│       │   ├── ipFilter.js       # Blacklist/whitelist IP checks
│       │   ├── rateLimiter.js    # Redis-backed sliding window
│       │   ├── authenticate.js   # JWT + API key validation
│       │   ├── rbac.js           # Role-based access control
│       │   └── aiThreatCheck.js  # Phase 2 placeholder (pass-through)
│       ├── models/
│       │   ├── RequestLog.js     # Request audit log schema
│       │   ├── BlacklistEntry.js # Blocked IPs schema
│       │   ├── WhitelistEntry.js # Trusted IPs schema
│       │   └── ApiKey.js         # Static API key schema
│       ├── routes/
│       │   ├── health.js         # GET /health endpoint
│       │   ├── proxy.js          # Reverse proxy configuration
│       │   └── auth.js           # Test token generation
│       ├── utils/
│       │   └── fingerprint.js    # Request fingerprinting (FR-1.5)
│       └── scripts/
│           └── seed.js           # Seed test data into MongoDB
│
├── services/
│   ├── user-service/             # Dummy User API backend
│   │   ├── Dockerfile
│   │   ├── package.json
│   │   └── src/index.js
│   └── order-service/            # Dummy Order API backend (admin-only)
│       ├── Dockerfile
│       ├── package.json
│       └── src/index.js
│
├── ai-engine/                    # Phase 2 scaffold (empty)
│   └── README.md
│
├── dashboard/                    # Phase 3 scaffold (empty)
│   └── README.md
│
└── docs/
    └── PRD.md                    # Product Requirements Document
```

---

## Prerequisites

- **Docker** & **Docker Compose** installed
- **Git** (optional, for version control)
- No Node.js installation required (Docker handles it)

---

## Quick Start

### 1. Clone and Configure

```bash
# Clone the repository
git clone <repository-url>
cd API_Security_Platform

# Copy environment template (edit if needed)
cp .env.example .env
```

### 2. Start All Services

```bash
# Build and start all containers
docker-compose up --build

# Or run in detached mode
docker-compose up --build -d
```

This starts 5 services:
| Service | Port | Description |
|---------|------|-------------|
| Gateway | 3000 | API Security Gateway |
| User Service | 4001 | Dummy user data API |
| Order Service | 4002 | Dummy order data API (admin-only) |
| Redis | 6379 | Rate limit counters |
| MongoDB | 27017 | Request logs, IP lists, API keys |

### 3. Seed Test Data

```bash
# Run the seed script inside the gateway container
docker-compose exec gateway npm run seed
```

This creates:
- **API Key** `test-api-key-001` (user role)
- **API Key** `admin-api-key-001` (admin role)
- **Blacklisted IP** `192.168.100.100`
- **Whitelisted IP** `127.0.0.1`

---

## Testing with curl

### Health Check (no auth required)

```bash
curl http://localhost:3000/health
```

Expected response:
```json
{
  "status": "healthy",
  "uptime": 42,
  "timestamp": "2025-08-12T12:00:00.000Z",
  "services": {
    "redis": "connected",
    "mongodb": "connected"
  }
}
```

### Generate JWT Tokens

```bash
# Generate a USER token
curl -X POST http://localhost:3000/auth/token \
  -H "Content-Type: application/json" \
  -d '{"username": "testuser", "role": "user"}'

# Generate an ADMIN token
curl -X POST http://localhost:3000/auth/token \
  -H "Content-Type: application/json" \
  -d '{"username": "admin", "role": "admin"}'
```

Save the returned `token` value for subsequent requests.

### Authentication Tests

```bash
# ❌ No token → 401 Unauthorized
curl http://localhost:3000/api/users

# ✅ With JWT token → 200 OK
curl http://localhost:3000/api/users \
  -H "Authorization: Bearer <YOUR_USER_TOKEN>"

# ✅ With API key → 200 OK
curl http://localhost:3000/api/users \
  -H "x-api-key: test-api-key-001"
```

### RBAC Tests

```bash
# ❌ User token on admin-only route → 403 Forbidden
curl http://localhost:3000/api/orders \
  -H "Authorization: Bearer <YOUR_USER_TOKEN>"

# ✅ Admin token on admin-only route → 200 OK
curl http://localhost:3000/api/orders \
  -H "Authorization: Bearer <YOUR_ADMIN_TOKEN>"

# ✅ Admin API key → 200 OK
curl http://localhost:3000/api/orders \
  -H "x-api-key: admin-api-key-001"
```

### Rate Limiting Test

```bash
# Send 105 rapid requests (limit is 100/min by default)
# The last few should return 429 Too Many Requests
for i in $(seq 1 105); do
  echo -n "Request $i: "
  curl -s -o /dev/null -w "%{http_code}" \
    http://localhost:3000/api/users \
    -H "x-api-key: test-api-key-001"
  echo ""
done
```

### Get a Specific User

```bash
curl http://localhost:3000/api/users/1 \
  -H "x-api-key: test-api-key-001"

# Non-existent user → 404
curl http://localhost:3000/api/users/999 \
  -H "x-api-key: test-api-key-001"
```

---

## Service Details

### API Gateway (Port 3000)

The central security layer. All client requests pass through its middleware chain:

1. **Request Logger** — Logs every request (IP, endpoint, method, timestamp, headers, fingerprint) to MongoDB `request_logs` collection
2. **IP Filter** — Checks client IP against `blacklist` (→ 403) and `whitelist` (→ bypass rate limiting) MongoDB collections
3. **Rate Limiter** — Redis-backed sliding window counter. Default: 100 requests per 60 seconds per IP. Returns 429 with `Retry-After` when exceeded
4. **Authenticate** — Validates JWT Bearer tokens OR `x-api-key` header. Returns 401 for missing/invalid credentials
5. **AI Threat Check** — *Phase 2 placeholder* — currently passes all requests through
6. **RBAC** — Checks `req.user.role` against route-level requirements. Returns 403 for insufficient privileges

### User Service (Port 4001)

- `GET /api/users` — Returns all fake users
- `GET /api/users/:id` — Returns a single user by ID

### Order Service (Port 4002)

- `GET /api/orders` — Returns all fake orders (admin-only via gateway RBAC)

---

## Configuration

All configuration is via environment variables in `.env`:

| Variable | Default | Description |
|----------|---------|-------------|
| `GATEWAY_PORT` | 3000 | Gateway listen port |
| `JWT_SECRET` | — | Secret key for JWT signing |
| `JWT_EXPIRATION` | 1h | Token expiration time |
| `MONGO_URI` | mongodb://mongodb:27017/... | MongoDB connection string |
| `REDIS_HOST` | redis | Redis hostname |
| `REDIS_PORT` | 6379 | Redis port |
| `RATE_LIMIT_MAX` | 100 | Max requests per window |
| `RATE_LIMIT_WINDOW_SECONDS` | 60 | Window duration in seconds |
| `USER_SERVICE_URL` | http://user-service:4001 | User service internal URL |
| `ORDER_SERVICE_URL` | http://order-service:4002 | Order service internal URL |

---

## Stopping the Platform

```bash
# Stop all services
docker-compose down

# Stop and remove volumes (clears MongoDB data)
docker-compose down -v
```

---

## What's Next

| Phase | Status | Description |
|-------|--------|-------------|
| Phase 1 — Core Gateway | ✅ Complete | Auth, logging, rate limiting, IP filtering, RBAC |
| Phase 2 — AI Integration | ✅ Complete | Isolation Forest model, risk scoring, auto-mitigation, circuit breaker |
| Phase 3A — Admin API Backend | ✅ Complete | `/admin` stats, traffic, alerts, blacklist/whitelist CRUD, system health, TTL & normalization switch |
| Phase 3B — React Dashboard | ✅ Complete | 4-page React/Vite/Recharts UI served by Nginx on `:5173` |
| Phase 3C — Extended Detection & Alerting | ⏳ Planned | Honeypots, temporary IP auto-blocking, BOLA/business-flow checks, email/Slack alerts |
| Phase 4 — Onboarding | ⏳ Planned | Developer self-service API registration |

---

## Phase 2 — AI Integration

Phase 2 adds a Python/FastAPI AI engine running an **Isolation Forest** model that scores every API request for anomalous behavior. Requests that exceed the risk threshold are blocked automatically, and a security alert is logged to MongoDB.

### Architecture (Updated)

```
Client Request
      │
      ▼
┌─────────────────────────────────────────────────────────┐
│              API Security Gateway (:3000)                │
│                                                          │
│  1. Request Logger    → MongoDB                          │
│  2. IP Filter         → Blacklist/Whitelist              │
│  3. Rate Limiter      → Redis (100 req/min)              │
│  4. Authenticate      → JWT / API Key                    │
│  5. AI Threat Check   → FastAPI AI Engine (:8001) ←──┐  │
│     ├─ Extract 6 behavioral features                  │  │
│     ├─ POST /score → { risk_score, is_anomalous }     │  │
│     ├─ score >= 0.6 → 403 + SecurityAlert (MongoDB)   │  │
│     └─ AI timeout/error → PASS THROUGH (circuit breaker) │
│  6. RBAC              → Role-based routing               │
└──────────┬────────────────────┬────────────────────────┘
           │                    │
           ▼                    ▼
   ┌──────────────┐    ┌──────────────┐
   │ User Service  │    │ Order Service │
   │   (:4001)     │    │   (:4002)     │
   └──────────────┘    └──────────────┘

   ┌───────────────────────────────────┐
   │       Python FastAPI AI Engine    │
   │              (:8001)              │
   │                                   │
   │  POST /score — Isolation Forest   │
   │  GET  /health — Model load status │
   │                                   │
   │  Model: isolation_forest.joblib   │
   │  Scaler: scaler.joblib            │
   └───────────────────────────────────┘
```

### New Files (Phase 2)

```
ai-engine/
├── Dockerfile                     # python:3.11-slim, minimal deps
├── requirements.txt               # fastapi, uvicorn, scikit-learn, joblib, pandas, numpy
├── train_model.py                 # Data loading, training, evaluation, artifact saving
├── app/
│   └── main.py                    # FastAPI service — POST /score, GET /health
├── data/
│   ├── generate_traffic.py        # Synthetic dataset generator
│   └── synthetic_traffic.csv      # 5 000 normal + 1 000 attack samples (generated)
└── model/
    ├── isolation_forest.joblib    # Trained model (generated by train_model.py)
    └── scaler.joblib              # Fitted StandardScaler (generated by train_model.py)

gateway/src/
├── middleware/aiThreatCheck.js    # Phase 2 implementation (replaces placeholder)
└── models/SecurityAlert.js        # New MongoDB collection: security_alerts
```

### Phase 2 Setup (Step-by-Step)

#### Option A — Run with Docker (recommended)

```bash
# 1. Build all containers (includes the AI engine)
docker-compose build

# 2. Train the model ONCE (writes model files to the ai_model_data volume)
docker-compose run --rm ai-engine python train_model.py

# 3. Start all services
docker-compose up -d

# 4. Verify AI engine is healthy
curl http://localhost:8001/health
```

#### Option B — Run locally (development)

```bash
# 1. Install Python dependencies
pip install -r ai-engine/requirements.txt

# 2. Generate the synthetic dataset
python ai-engine/data/generate_traffic.py

# 3. Train the model
python ai-engine/train_model.py

# 4. Start the AI engine (keep this running)
uvicorn app.main:app --host 0.0.0.0 --port 8001 --app-dir ai-engine

# 5. Start the gateway (separate terminal)
cd gateway && npm start
```

### AI Engine Endpoints

#### `GET /health`

```bash
curl http://localhost:8001/health
```

```json
{
  "status": "healthy",
  "model_loaded": true,
  "model_file": "/app/model/isolation_forest.joblib",
  "scaler_file": "/app/model/scaler.joblib",
  "error": null
}
```

#### `POST /score` — Direct scoring test

```bash
# Normal traffic sample — should NOT be anomalous
curl -X POST http://localhost:8001/score \
  -H "Content-Type: application/json" \
  -d '{
    "requests_per_minute": 12.5,
    "unique_endpoints_accessed_last_5min": 3,
    "failed_auth_count_last_5min": 0,
    "avg_payload_size_bytes": 512.0,
    "time_since_last_request_ms": 8500.0,
    "is_sequential_id_pattern": 0
  }'
```

```json
{
  "risk_score": 0.1823,
  "is_anomalous": false,
  "latency_ms": 2.1
}
```

```bash
# DDoS-like traffic — should be flagged as anomalous
curl -X POST http://localhost:8001/score \
  -H "Content-Type: application/json" \
  -d '{
    "requests_per_minute": 1200.0,
    "unique_endpoints_accessed_last_5min": 2,
    "failed_auth_count_last_5min": 0,
    "avg_payload_size_bytes": 80.0,
    "time_since_last_request_ms": 15.0,
    "is_sequential_id_pattern": 0
  }'
```

```json
{
  "risk_score": 0.9341,
  "is_anomalous": true,
  "latency_ms": 1.8
}
```

### Testing the Full Gateway Integration

These tests exercise the gateway's `aiThreatCheck` middleware end-to-end.

#### Normal Request — Passes Through

```bash
# A legitimate API request with normal behavioral metrics
curl http://localhost:3000/api/users \
  -H "x-api-key: test-api-key-001"
# Expected: 200 OK (or proxied response from user-service)
```

#### Simulating a Flagged Request

The gateway extracts behavioral features from Redis and MongoDB. To simulate
an anomalous request being blocked, you can either:

**A) Send many rapid requests** (raises requests_per_minute):
```bash
# Send 200 rapid requests — the rate counter in Redis will spike
# The 101st+ will be rate-limited (429), but the AI engine will
# also flag earlier requests as anomalous once the rate climbs
for i in $(seq 1 200); do
  curl -s -o /dev/null -w "%{http_code}\n" \
    http://localhost:3000/api/users \
    -H "x-api-key: test-api-key-001"
done
```

**B) Trigger many auth failures** (raises failed_auth_count_last_5min):
```bash
# Send requests with invalid tokens — each logs a 401
for i in $(seq 1 30); do
  curl -s -o /dev/null -w "%{http_code}\n" \
    http://localhost:3000/api/users \
    -H "Authorization: Bearer invalid-token-$i"
done

# Now send a valid request — the failed_auth_count feature will be elevated
curl -v http://localhost:3000/api/users \
  -H "x-api-key: test-api-key-001"
# This may return 403 if the AI engine flags the elevated auth-failure count
```

**C) Check security alerts in MongoDB:**
```bash
docker-compose exec mongodb mongosh api_security_platform \
  --eval "db.security_alerts.find({}, {ip:1, riskScore:1, severity:1, features:1}).limit(5).pretty()"
```

#### Circuit Breaker Test

```bash
# 1. Stop the AI engine to simulate an outage
docker-compose stop ai-engine

# 2. Send a request — should PASS THROUGH (not blocked)
# Look for the "Circuit breaker active" warning in gateway logs
curl http://localhost:3000/api/users \
  -H "x-api-key: test-api-key-001"
# Expected: 200 OK (circuit breaker allows pass-through)

# 3. Check gateway logs for the warning
docker-compose logs gateway | grep "Circuit breaker"

# 4. Restart the AI engine
docker-compose start ai-engine
```

### New Environment Variables (Phase 2)

| Variable | Default | Description |
|----------|---------|-------------|
| `AI_ENGINE_URL` | `http://ai-engine:8001` | FastAPI service URL (internal Docker network) |
| `AI_ENGINE_PORT` | `8001` | Port exposed on host |
| `AI_ENGINE_TIMEOUT_MS` | `500` | Max ms to wait for AI scoring (circuit breaker) |
| `AI_RISK_THRESHOLD` | `0.6` | Risk score [0–1] above which requests are blocked |

### Model Performance

The Isolation Forest is trained **unsupervised** (no labels used during training).
The label column in the CSV is used only for post-hoc evaluation.

| Metric | Achieved | PRD Target | Base Paper |
|--------|----------|------------|------------|
| **Precision** | **0.732** | ≥ 0.85 | 0.94 |
| **Recall** | **0.732** | ≥ 0.80 | 0.91 |
| **F1-Score** | **0.732** | — | — |
| **False Positive Rate** | **0.054** | < 0.10 | — |
| **Accuracy** | **0.91** | — | — |

Run `python ai-engine/train_model.py` to reproduce these numbers.

> **Why P/R are below PRD targets — an important academic note:**
>
> Isolation Forest is an **unsupervised** algorithm — it has no access to the label
> column during training. It sets its decision boundary purely from the data distribution.
> When `contamination=0.167` (the true attack fraction), it will flag exactly 16.7% of all
> samples as outliers regardless of how we arrange the feature distributions.
>
> The PRD's precision/recall targets (≥0.85/0.80) and the base paper's benchmarks
> (0.94/0.91) are achieved with **supervised** or **semi-supervised** methods where
> labels guide the decision boundary. For an unsupervised model on a class-imbalanced
> dataset (83% normal, 17% attack), P/R of 0.73 is a strong result — the FPR of 5.4%
> comfortably beats the PRD's < 10% target.
>
> For the final demo, tune `AI_RISK_THRESHOLD` in `.env` to shift the operating point:
> - **Raise** (e.g. 0.75) → higher precision (fewer false blocks), lower recall
> - **Lower** (e.g. 0.45) → higher recall (fewer attacks escape), more false positives

---

## Phase 3 (Step A) — Admin API Backend

Phase 3 Step A adds the backend API required by the upcoming React dashboard,
mounted at `/admin` on the gateway. All `/admin` routes require authentication
and the `admin` role (JWT Bearer token or `x-api-key` with role `admin`).

### Design Highlights

- **Isolated from `/api` telemetry:** `/admin` requests bypass `requestLogger`
  and `aiThreatCheck` so dashboard polling never pollutes behavioral features
  or triggers false flood alerts.
- **Separate rate limit:** Uses its own Redis key prefix (`admin_ratelimit:`)
  and higher default limit (`600` req / `60s`).
- **Origin-restricted CORS:** Only allows the origin(s) set in
  `DASHBOARD_ORIGIN` (comma-separated for multiple).
- **Bounded MongoDB storage:** `request_logs` gets a TTL index controlled by
  `LOG_RETENTION_DAYS` (default `7` days), plus a `{ timestamp: -1, ip: 1 }`
  compound index. `security_alerts` gets a `{ createdAt: -1 }` index.
- **Endpoint normalization switch:** Stores `endpointNormalized` on every
  `request_logs` document (query stripped, numeric/UUID segments replaced with
  `:id`). The AI unique-endpoints feature continues using raw `endpoint` unless
  `NORMALIZE_ENDPOINTS=true` (retraining required before enabling).

### Admin Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/admin/stats/overview?range=24h` | Total requests, status counts (`2xx`, `4xx`, `403`, `429`, `5xx`), AI blocks, active blacklist count, avg AI latency, and threat level (`low`, `elevated`, `high`) |
| `GET` | `/admin/stats/timeseries?range=24h&bucket=5m` | Bucketed total & blocked request counts via MongoDB aggregation |
| `GET` | `/admin/traffic` | Paginated `request_logs` (filters: `ip`, `endpoint`, `status`, `from`, `to`, `page`, `limit` max `200`). Raw `headers` are omitted from list responses |
| `GET` | `/admin/alerts` | Paginated `security_alerts` including `features` and `riskScore` (filters: `minScore`, `ip`, `from`, `to`, `page`, `limit` max `200`) |
| `GET` | `/admin/alerts/:id` | Single security alert detail with features and risk score |
| `GET` | `/admin/blacklist` | List blacklist entries with computed `active` status |
| `POST` | `/admin/blacklist` | Add/update blacklist entry (`{ ip, reason?, expiresAt? }`) |
| `DELETE` | `/admin/blacklist/:identifier` | Remove blacklist entry by MongoDB `_id` or IP address |
| `GET` | `/admin/whitelist` | List whitelist entries with computed `active` status |
| `POST` | `/admin/whitelist` | Add/update whitelist entry (`{ ip, reason?, expiresAt? }`) |
| `DELETE` | `/admin/whitelist/:identifier` | Remove whitelist entry by MongoDB `_id` or IP address |
| `GET` | `/admin/system` | Gateway uptime, MongoDB/Redis status, AI engine `/health` probe, threshold, and rate-limit settings |

### New Environment Variables (Phase 3 Step A)

| Variable | Default | Description |
|----------|---------|-------------|
| `DASHBOARD_ORIGIN` | `http://localhost:5173` | Allowed CORS origin(s) for `/admin` (comma-separated) |
| `ADMIN_RATE_LIMIT_MAX` | `600` | Max `/admin` requests per window |
| `ADMIN_RATE_LIMIT_WINDOW_SECONDS` | `60` | Window size (seconds) for `/admin` rate limit |
| `LOG_RETENTION_DAYS` | `7` | TTL retention (days) for MongoDB `request_logs` |
| `NORMALIZE_ENDPOINTS` | `false` | Use `endpointNormalized` in AI unique-endpoints feature (**requires model retraining if set to `true`**) |

### Rebuild & Test (Phase 3 Step A)

```powershell
# Rebuild and restart ONLY the gateway container (avoids rebuilding ai-engine)
docker compose up -d --build --no-deps gateway

# Run the PowerShell smoke-test script (exercises every /admin endpoint)
.\scripts\test-admin.ps1
```

---

## Phase 3 (Step B) — React Dashboard

Phase 3B adds a lightweight React admin dashboard in `dashboard/` built with
**Vite**, **React Router**, and **Recharts** (no extra UI library), served via
`nginx:alpine` on host port `5173` (matching `DASHBOARD_ORIGIN`).

### Features

- **Sign-in (`/login`):** Prompts for the admin API key, validates it against
  `GET /admin/system`, and stores it only in React memory and `sessionStorage`
  (never `localStorage`, never hard-coded). Shows clear errors for `401` and
  `403`.
- **Overview (`/`):** KPI cards (total requests, blocked by AI, rate-limited
  429, active blacklist, average AI latency, threat-level badge), Recharts line
  chart (`1h`, `24h`, `7d`), and the 5 latest alerts.
- **Live Traffic (`/traffic`):** Filterable by IP, endpoint, status, and time
  range, with pagination, color-coded status badges, and a Pause/Resume polling
  toggle.
- **Alerts (`/alerts`):** Filterable by min risk score, IP, and time range,
  with a detail panel showing the risk score vs threshold, the 6 behavioral
  features, and triggered reasons (high request rate, many endpoints, failed
  logins, sequential IDs).
- **Admin (`/admin`):** Blacklist and whitelist tables with add (IP, reason,
  optional expiry) and confirmed remove controls, plus a system health and
  configuration panel.
- **Hardware-friendly polling:** Polls every 10–15s, pauses when the browser
  tab is hidden, and automatically slows down (exponential backoff up to 60s)
  if the gateway returns HTTP `429`.

### Build & Open the Dashboard

```powershell
# Build and start ONLY the dashboard container (reuses node:18-alpine layer)
docker compose up -d --build --no-deps dashboard

# Open in browser
start http://localhost:5173
```

To point the dashboard at a different gateway URL, set `VITE_GATEWAY_URL`
before building:

```powershell
$env:VITE_GATEWAY_URL = "http://localhost:3000"
docker compose up -d --build --no-deps dashboard
```

For local Vite development (without Docker):

```powershell
cd dashboard
npm install
npm run dev
```

