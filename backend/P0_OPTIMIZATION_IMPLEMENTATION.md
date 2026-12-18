# P0 Optimization Implementation Report

**Project:** `D:\net\backend` (Node.js + Express + Prisma `6.19.3` + PostgreSQL)  
**Audit Reference:** [DATABASE_BACKEND_PERFORMANCE_AUDIT.md](file:///d:/net/backend/DATABASE_BACKEND_PERFORMANCE_AUDIT.md)

---

## 1. Implemented P0 Modules & Modified Files

### P0-1: Excel Import Performance
- **Modified:** `src/modules/customer-imports/imports.service.ts`
  - Chunked VC conflict lookup (`VC_LOOKUP_CHUNK_SIZE = 10000`) instead of full-table scans.
  - Chunked import row writes (`BULK_WRITE_CHUNK_SIZE = 2000`) and capped `summaryJson.errors` (`MAX_SUMMARY_ERRORS = 500`) while preserving full error export from `customer_import_rows`.
  - Atomic batch status claim (`PREVIEW -> COMPLETED`) + bulk `UNNEST` / `createMany` writes inside an ACID transaction (`TX_OPTIONS.importConfirm`).

### P0-2: Dashboard & Report Aggregations
- **Modified:** `src/modules/dashboard/dashboard.service.ts`, `src/modules/reports/reports.service.ts`, `src/modules/reports/reports.routes.ts`
  - Moved customer counts, expected/collected/outstanding revenue, daily/monthly trends, locality summaries, worker summaries, and payment-mode aggregations from Node.js memory into parameterized PostgreSQL SQL (`SUM`, `COUNT`, `GROUP BY`, CTEs).

### P0-3: Customer Search, Locality Grouping, & Filtering
- **Modified:** `src/modules/customers/customers.service.ts`
  - Rewrote `getCustomersGroupedByLocality` into a single parameterized PostgreSQL CTE without loading customer lists into Node.js.
  - Added exact `customer_vc_numbers` lookup and `>=3`-char trigram VC lookup (`VC_SEARCH_ID_CAP = 1000`) with safe short-term fallback, deterministic ID tie-breaker sorting, SQL `paymentStatus` CTE pagination (`COUNT(*) OVER()::int`), and differential `syncCustomerVcNumbers`.
- **Created Migration SQL (unapplied on `cable_tv_db`):** `prisma/migrations/20261217104500_p03_customer_search_indexes/migration.sql`
  - Enables `pg_trgm` and creates 6 additive indexes (`customers_user_name_trgm_idx`, `customers_ph_number_trgm_idx`, `customers_network_id_trgm_idx`, `customer_vc_numbers_vc_number_trgm_idx`, `customers_active_locality_name_idx`, `customers_active_loc_lower_pack_idx`).

### P0-4: Connection Pooling, Timeouts, Readiness, Error Mapping, & Shutdown
- **`prisma/schema.prisma`**: Added `directUrl = env("DIRECT_URL")` to `datasource db`.
- **`.env` (local dev only) & `.env.example`**: Added non-secret `DIRECT_URL="${DATABASE_URL}"` alias in `.env` so Prisma CLI tools (`validate`, `generate`, `migrate`) work locally without modifying `DATABASE_URL` or secrets; documented pooled `DATABASE_URL`, direct `DIRECT_URL`, and configurable pool/timeout environment variables in `.env.example`.
- **`src/config/env.ts`**: Added `DIRECT_URL` fallback resolution and configurable pool/timeout knobs (`DB_POOL_LIMIT=5`, `DB_POOL_TIMEOUT_SECONDS=15`, `DB_CONNECT_TIMEOUT_SECONDS=10`, `TX_MAX_WAIT_MS=5000`, `TX_TIMEOUT_MS=10000`, `IMPORT_PREVIEW_TX_TIMEOUT_MS=30000`, `IMPORT_CONFIRM_TX_TIMEOUT_MS=60000`, `HEALTH_CHECK_TIMEOUT_MS=1800`, `SHUTDOWN_TIMEOUT_MS=8000`).
- **`src/config/prisma.ts`**:
  - Unconditional `globalForPrisma.prisma` singleton across all environments.
  - `buildRuntimeDatabaseUrl()` applies configurable `connection_limit`, `pool_timeout`, and `connect_timeout` defaults (does **not** force `?pgbouncer=true` because Neon runs PgBouncer `1.22.0+` with protocol-level prepared statement support; preserves `?pgbouncer=true` if explicitly present for PgBouncer `< 1.21.0`).
  - Named transaction timeout presets (`TX_OPTIONS.default`, `TX_OPTIONS.payment`, `TX_OPTIONS.importPreview`, `TX_OPTIONS.importConfirm`).
  - Isolated 1-connection `probePrisma` (`connection_limit=1`, `pool_timeout=1`, `connect_timeout=1`) executing `SET LOCAL statement_timeout` + `SELECT 1` inside `checkDatabaseHealth()` so readiness probes return within `< 2s` during both main-pool exhaustion and DB outages without leaking dangling queries.
  - `withReadRetry()` helper strictly for safe, read-only operations on transient connection errors (`P1001`, `P1002`, `P1017`, `P2024`); **non-idempotent mutations (`recordPayment`, `reversePayment`, `confirmCustomerImport`) are never auto-retried**.
  - `disconnectPrisma()` cleanly tears down both main and probe clients.
- **`src/app.ts`**: Added `GET /health/ready` DB readiness endpoint (`200 ready` / `503 not_ready`) alongside fast liveness `GET /health`.
- **`src/server.ts`**: Configured `keepAliveTimeout = 65000` / `headersTimeout = 66000` (above Cloud Run/GFE idle timeout) and idempotent `SIGINT`/`SIGTERM` draining (`closeIdleConnections()`, active request drain via `server.close()`, bounded `SHUTDOWN_TIMEOUT_MS = 8000` inside Cloud Run's 10s grace period, `disconnectPrisma()`).
- **`src/middleware/errorHandler.ts`**: Added structured HTTP mapping for `P2024` (`503 POOL_TIMEOUT`), `P2028` (`504 TRANSACTION_TIMEOUT`), `P2034` (`409 TX_CONFLICT`), `P1001`/`P1002`/`P1008`/`P1017` & `PrismaClientInitializationError` (`503 DB_UNAVAILABLE`), raw PG `57014` (`504 QUERY_TIMEOUT`), `55P03` (`409 LOCK_CONTENTION`), and `53300` (`503 DB_CONNECTION_LIMIT`).
- **`src/modules/payments/payments.service.ts`**, **`customers.service.ts`**, **`admins.service.ts`**, **`workers.service.ts`**, **`localities.service.ts`**, **`imports.service.ts`**: Applied explicit `TX_OPTIONS` presets to all interactive `$transaction` blocks.
- **`Dockerfile`**: Removed `npx prisma migrate deploy &&` from `CMD` so autoscaling containers boot directly with `CMD ["node", "dist/server.js"]` while migrations execute separately via CI or Cloud Run Job using `DIRECT_URL`.

---

## 2. Production Database & Cloud Run Deployment Configuration

### PostgreSQL Role / Session Timeouts (Apply on Target Neon Role / DB)
```sql
-- Apply on Neon application role/database (not applied automatically to cable_tv_db)
ALTER ROLE <app_role> SET statement_timeout = '15000';
ALTER ROLE <app_role> SET idle_in_transaction_session_timeout = '10000';
ALTER ROLE <app_role> SET lock_timeout = '5000';
```

### Neon Connection Strings & PgBouncer Client vs. Backend Connections
- **`DATABASE_URL` (Runtime queries — Neon `-pooler` host, PgBouncer `1.22.0+` transaction mode):**  
  `postgresql://<user>:<password>@ep-<endpoint>-pooler.<region>.aws.neon.tech/<db>?sslmode=require&connection_limit=5&pool_timeout=15&connect_timeout=10`  
  *(Only add `&pgbouncer=true` if fronting PostgreSQL with PgBouncer `< 1.21.0`.)*
- **`DIRECT_URL` (Migrations only — Direct Neon host, no `-pooler`):**  
  `postgresql://<user>:<password>@ep-<endpoint>.<region>.aws.neon.tech/<db>?sslmode=require&connect_timeout=15`
- **Client vs. Backend Connection Distinction:**  
  `DB_POOL_LIMIT` controls **client connections opened from each Node container to Neon PgBouncer** (e.g., `5` instances × `5` = `25` pooled client connections). Because Neon PgBouncer runs in transaction pooling mode, actual **PostgreSQL backend connections** are lower and shared dynamically across active SQL transactions only, preventing backend `max_connections` saturation and context-switch overhead.

### Cloud Run Initial Benchmark Values (Configurable)
- **`DB_POOL_LIMIT` / `connection_limit`:** `5` (initial pilot starting point; tune via env without rebuilding image)
- **Concurrency:** `40` requests/container (`1 vCPU`, `1 GiB` RAM)
- **Max Instances:** `5` (`5 × 5 = 25` max PgBouncer client sockets across 200 concurrent HTTP request slots)
- **Migrations Job:** Run `npx prisma migrate deploy` (with `DIRECT_URL` injected from Secret Manager) in CI or a dedicated Cloud Run Job **before** routing traffic to new revisions.

---

## 3. Isolated P0-4 Verification & Benchmark Results

All tests ran strictly on isolated temporary databases (`cable_tv_bench_p04`, `cable_tv_bench_p04_vitest`, both dropped cleanly on exit) with `30,000` customers, `48,000` VCs, `100,000` payments, `20` workers, `5` admins, `10` localities, and active PostgreSQL timeouts (`statement_timeout=15s`, `idle_in_transaction_session_timeout=10s`, `lock_timeout=5s`):

### Lifecycle, Timeout, Readiness, & Race Checks
- **Existing Vitest Integration Suite (`tests/api.integration.test.ts` on `cable_tv_bench_p04_vitest`):** `1` test file passed, **`9 passed` / `0` failed** (`4.00s`).
- **DB Outage Readiness (`GET /health/ready` against unreachable DB):** Returned **`503 not_ready` in `1,017.7 ms`** (`< 2,000 ms`).
- **Pool Saturation Isolation (`connection_limit=2, pool_timeout=1`):** Concurrent third request failed cleanly with **`P2024 -> 503 POOL_TIMEOUT`**, while `/health/ready` stayed isolated and returned **`200 ready` in `88.3 ms`**.
- **PostgreSQL Timeouts & Error Mapping:** Live `SET LOCAL statement_timeout` triggered PG `57014 -> 504 QUERY_TIMEOUT`; `55P03 -> 409 LOCK_CONTENTION`, `P2028 -> 504 TRANSACTION_TIMEOUT`, `P1001 -> 503 DB_UNAVAILABLE`.
- **Graceful `SIGTERM` Drain (`dist/server.js`):** Drained an active `/api/dashboard` request (`200 OK`), closed idle sockets/Prisma pools, and exited with code `0` in `5,364 ms` (`< 8,000 ms` budget).
- **Duplicate `idempotencyKey` Race (`20` concurrent identical `POST /api/payments`):** **`201 Created = 1`**, **`409 Conflict = 19`**, `0` duplicate payments.
- **Large Excel Imports Under Active PG Timeouts (`statement_timeout=15s`, `idle_in_transaction_session_timeout=10s`, `lock_timeout=5s`):**
  - `10,000` rows APPEND: Preview `1,442.9 ms`, Confirm **`2,451.3 ms`**, `10,000` inserted (`0` timeouts).
  - `30,000` rows APPEND: Preview `3,700.5 ms`, Confirm **`6,522.9 ms`**, `30,000` inserted (`0` timeouts).

### Concurrency Matrix (`connection_limit = 5` per instance, `0` errors across all runs)

| Scenario | c=5 avg / p95 / p99 (RPS) | c=10 avg / p95 / p99 (RPS) | c=20 avg / p95 / p99 (RPS) | c=50 avg / p95 / p99 (RPS) | Max `pg_stat_activity` Conns |
|---|---|---|---|---|---:|
| **Single Instance: Super Admin Dashboard (`8`-query `Promise.all`)** | `208.62` / `328.5` / `328.5` ms (`21.77`) | `298.13` / `405.28` / `405.28` ms (`26.68`) | `522.50` / `700.03` / `710.07` ms (`29.85`) | `1,376.03` / `1,885.69` / `1,916.35` ms (`27.28`) | `6` (`5` app + `1` warm probe) |
| **Single Instance: Admin Dashboard (`4`-query `Promise.all`)** | `39.01` / `54.91` / `54.91` ms (`109.8`) | `112.13` / `192.72` / `192.72` ms (`65.72`) | `293.15` / `390.54` / `401.37` ms (`52.79`) | `738.98` / `963.67` / `994.94` ms (`52.06`) | `5` |
| **Single Instance: Concurrent Payments** | `18.95` / `33.97` / `33.97` ms (`256.68`) | `28.62` / `47.68` / `48.08` ms (`330.92`) | `51.94` / `62.85` / `63.99` ms (`355.03`) | `112.12` / `140.62` / `150.36` ms (`416.5`) | `5` |
| **Multi-Instance (`3 × limit 5 = 15`): Mixed Dashboards + Payments** | `107.13` / `264.53` / `264.53` ms (`40.6`) | `113.89` / `311.02` / `324.67` ms (`60.36`) | `216.77` / `622.28` / `640.24` ms (`60.64`) | `525.99` / `1,511.72` / `1,561.92` ms (`61.17`) | **`15`** (`12` at c=5, `13` at c=10, `15` at c=20/50) |

---

## 4. Documented Limitations, Payment Idempotency Note, & Next Recommendations

1. **Payment Idempotency Key Limitation (Preserved Behavior):**  
   `recordPayment` (`src/modules/payments/payments.service.ts:44-46`) currently defaults `idempotencyKey` to `auto:${customerId}:${actorId}:${amount}:${paymentMode}:${Math.floor(Date.now() / 10000)}` when the client omits one. This 10-second time bucket prevents accidental rapid double-taps within the same 10s window, but a manual or network retry after >10s (or spanning a 10s boundary) generates a new key and would record a duplicate payment if retried blindly.  
   **Proposed Follow-Up:** Generate a stable UUID v4 `idempotencyKey` per payment-submission attempt in the React Native payment confirmation screen (persisting the key across client retries until terminal success/rejection) and eventually require client `idempotencyKey` on `POST /api/payments`.
2. **Pool Queuing on Heavy `Promise.all` Dashboards (`connection_limit=5`):**  
   At `c=50` simultaneous Super Admin dashboard requests (`50 × 8 = 400` concurrent SQL promises funneling through `5` connections), queuing raises p99 latency to `1.92s`. Adjust `DB_POOL_LIMIT` upward carefully only alongside Neon compute sizing, or consolidate dashboard queries in P1/P2.
3. **Read-Retry Integration Scope:**  
   `withReadRetry()` is exported and unit-verified in `src/config/prisma.ts`, ready to wrap read-only service queries if transient Neon wake-up/socket resets are observed in production telemetry.
4. **Pending Migration on `cable_tv_db`:**  
   `cable_tv_db` remains untouched (`6` migrations applied). Before deploying P0-3 indexes to production or staging, review and apply `20261217104500_p03_customer_search_indexes` via `DIRECT_URL` (`npx prisma migrate deploy`).
