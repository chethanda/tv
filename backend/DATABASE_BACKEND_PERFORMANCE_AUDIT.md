# Database Architecture & Backend Performance Audit

**Project:** Cable TV Customer Management & Payment Collection System (`d:\net\backend`)  
**Stack:** Node.js, Express.js, TypeScript, Prisma ORM `6.19.3`, PostgreSQL (`19.0` local / Neon PostgreSQL + Google Cloud Run planned)  
**Audit Scope:** Phases 1–12 Read-Only Database & Backend Performance Audit + Isolated Synthetic Benchmark (no production schema, migration, or live data changes performed)  

---

## Executive Summary & Overall Assessment

### Overall Assessment: **`NEEDS OPTIMIZATION`**

The core transactional paths (`POST /api/payments`, `GET /api/customers` locality-scoped page 1, `GET /api/customers/:id`, and `CustomerVcNumber` exact uniqueness checks) perform well at the pilot target of **30,000 customers** and **100,000 payments** under **5–20 concurrent users** (`15–50 ms` average latency, `0` errors). However, **four architectural bottlenecks** surfaced by code inspection and isolated load benchmarking prevent declaring the system pilot-safe without targeted fixes:

1. **P0 — Large Excel Imports Fail (`500 / P2028`):** Confirming a **10,000-row** Excel import failed in **`5,147.7 ms`** with Prisma `P2028` (*Transaction not found / expired*). `confirmCustomerImport` runs sequential per-row queries inside Prisma's default `5,000 ms` interactive transaction window (~40,000 round trips for 10k rows; impossible at 30k–100k rows).
2. **P0 — Reports & Dashboards Compute Aggregates in Node.js Memory:** `daily` / `weekly` / `monthly` reports and `getSuperAdminDashboard` / `getAdminDashboard` / `getCustomersGroupedByLocality` pull all matching payment rows (`findMany`) and customer rows into Node.js memory. Under **50 concurrent users**, `Daily Report` degraded to **`5,646 ms` avg (`5,873 ms` p99, `8.85 RPS`)** and pushed Node.js RSS to **`861.9 MB`**, whereas PostgreSQL computes the same `GROUP BY date_trunc('day', payment_date)` in **`10.30 ms`** using `56 KB` of sort/hash memory.
3. **P0 — Customer Search Causes Full Table Scans (`Seq Scan`) & VC Index Bypass:** `listCustomers` issues a 5-column `ILIKE '%term%'` (`user_name`, `ph_number`, `vc_number_1`, `vc_number_2`, `network_id`). Measured `EXPLAIN ANALYZE` confirmed a **`37.77 ms` `Seq Scan`** reading 30,000 rows (`26,000` discarded) and **`548–628 ms` avg (`909–935 ms` p99)** at 50 concurrency, even though `customer_vc_numbers_vc_number_key` resolves an exact VC lookup in **`0.029 ms`**.
4. **P0 — `paymentStatus` Customer Filter Loads All Matching Customers Into Memory:** `GET /api/customers?paymentStatus=UNPAID` (`customers.service.ts:293-321`) fetches every matching customer and passes huge `IN (...)` UUID arrays to `payment.groupBy` before slicing `skip/take` in Node.js.

---

## 1. Existing Database Architecture

- **PostgreSQL Engine (Local):** PostgreSQL `19.0` (x86_64-windows), live database `cable_tv_db` (`328` customers, `617` VCs, `2` payments, `3` localities, `3` users, `6` applied migrations, `45` B-tree indexes). `pg_trgm 1.6` extension is available (`installed_version: null`).
- **Tables (11 domain tables):** `users`, `areas`, `localities`, `admin_localities`, `customers`, `customer_vc_numbers`, `payments`, `payment_reversals`, `customer_import_batches`, `customer_import_rows`, `audit_logs`.
- **Key Architectural Patterns:**
  - `UUID` primary keys generated client/Prisma-side (`uuid()` / `gen_random_uuid()`).
  - Soft-archival (`is_archived`, `archived_at`) on `customers` and soft-deletion (`deleted_at`) on `users`.
  - Immutable financial ledger: `payments` are never updated/deleted for edits; reversals set `is_reversed = true` plus a 1:1 `payment_reversals` row.
  - Separate `customer_vc_numbers` table enforcing global VC uniqueness across both `vc_number_1` and `vc_number_2`.

---

## 2. Phase 1: Table-by-Table Schema Review

| # | Table | Normalization & Relationships | Column Types, Nullability & Defaults | Index & Multi-Million Scale Assessment |
|---|---|---|---|---|
| 1 | **`users`** (`User`) | 3NF; self-referential hierarchy `parent_admin_id -> users.id`. Clean separation of Super Admin / Admin / Worker roles. | `phone` & `email` nullable `VarChar` (`@unique` allows multiple NULLs in PG). `upi_id`, `upi_qr_path`, `refresh_token_hash` nullable. Note: storing multi-session JSON in `refresh_token_hash` (`TEXT`) works for 5 devices cleanly. `phone` `VarChar(30)` is fine (`10` digits enforced at validation). | Existing: `pkey`, `email` unique, `phone` unique, `(role, is_active)`, `(parent_admin_id)`. Sufficient for thousands of admins/workers; add partial active filter only if soft-deleted user count grows large. |
| 2 | **`areas`** (`Area`) | 3NF parent grouping for `localities`. Currently unused (`0` rows in `cable_tv_db`) as localities group directly. | `id`, `name`, `normalized_name`, `is_active`, timestamps all appropriate. | **Redundant index/constraint check:** `areas` has unique constraints on *both* `name` and `normalized_name`. Keep `normalized_name` unique; `name` uniqueness can block case-variant display naming if ever needed, though harmless at small row counts. |
| 3 | **`localities`** (`Locality`) | 3NF; links to optional `area_id` and M:N to admins via `admin_localities`. | `normalized_name` unique prevents `"ARCH ROAD"` vs `"arch_road"` duplicates. `allow_multi_admin` boolean default `false`. | Existing: `pkey`, `normalized_name` unique, `is_active`, `area_id`. Table stays tiny (`10–1,000` rows); scales effortlessly. |
| 4 | **`admin_localities`** (`AdminLocality`) | Pure 3NF junction table between `users` (`ADMIN`) and `localities`. Surrogate `id` PK alongside `UNIQUE(admin_id, locality_id)`. | `id` surrogate PK + `assigned_at` timestamp are clean. | Composite unique `(admin_id, locality_id)` accelerates `admin -> localities` (`getAccessibleLocalityIds`), and `(locality_id)` covers reverse lookup. Well-indexed. |
| 5 | **`customers`** (`Customer`) | Mostly 3NF, with intentional denormalization of `vc_number_1` & `vc_number_2` alongside `customer_vc_numbers`, plus `admin_id` ownership cache alongside `admin_localities`. `normalized_name` duplicates `user_name` for case-insensitive matching/sorting—**good**, except `listCustomers` ignores `normalized_name` and queries `user_name ILIKE` and sorts by `user_name`! | `price Decimal(12,2)` appropriate for currency. `ph_number VarChar(50)` appropriate (`10`-digit string + legacy imports). `vc_number_1`, `vc_number_2`, `network_id`, `pack_name` nullable strings. Missing composite `(locality_id, is_archived, user_name)` and trigram (`pg_trgm`) search indexes. | At 30k–1M rows, existing single-column B-trees (`normalized_name`, `ph_number`, `network_id`, `pack_name`) cannot help `ILIKE '%...%'` searches or `(locality_id, is_archived) ORDER BY user_name` sorts without extra heap reads & in-memory `Sort`. |
| 6 | **`customer_vc_numbers`** (`CustomerVcNumber`) | Dedicated uniqueness enforcement table (`1:N` from `customers`, max 2 rows per customer). Eliminates duplicate-across-2-columns constraint impossibility in standard B-tree columns. | `vc_number VarChar(100) UNIQUE`, `customer_id UUID`. Only stores uppercase trimmed VC strings; fast 3-buffer index probes (`0.029 ms`). | Has `vc_number` unique + `(customer_id)` B-tree. Missing **search use**: `listCustomers` doesn't leverage it, and imports rewrite rows unnecessarily (`deleteMany` + `createMany`). Scales cleanly to 2M+ VC rows (`~10 MB` at 48k rows -> `~210 MB` at 1M rows). |
| 7 | **`payments`** (`Payment`) | Append-only ledger (`customer_id`, `collector_id`, `admin_id`, `idempotency_key`, `amount Decimal(12,2)`, `payment_date`, `is_reversed`). Missing `locality_id` denormalization column forces a join to `customers` for every locality-filtered report and collection query! | `amount Decimal(12,2)`, `payment_mode` enum, `idempotency_key` unique prevent double-charges accurately. `receipt_photo_path` nullable. **Missing `locality_id` snapshot column** if historical customer locality changes shouldn't retroactively alter past locality collection totals, or to avoid joining `customers` in `10M`-row aggregations. | At 100k rows (`32 MB` total: `15 MB` heap, `17 MB` indexes). Indexes `(is_reversed, payment_date)` / `(admin_id, payment_date)` etc. exist, but **all 4 date indexes lack `is_reversed = false` partial predicate or `INCLUDE (amount)`**, forcing heap fetches (`1,718` heap blocks in 30-day range scan!). At 5M–10M payments, full-range scans without partial covering indexes or partitioning will degrade significantly. |
| 8 | **`payment_reversals`** (`PaymentReversal`) | Clean 1:1 audit extension table for `payments` (`payment_id` unique FK). Keeps reversal metadata out of the hot `payments` tuple. | `reason VarChar(500)`, `reversed_at`. Compact and rarely written (~1–2% of payments). | `pkey` + `payment_id` unique are sufficient. Scales cleanly. |
| 9 | **`customer_import_batches`** (`CustomerImportBatch`) | Tracks import lifecycle (`PREVIEW` -> `COMPLETED`/`FAILED`/`CANCELLED`) and aggregate counts. | `summary_json` (`Json?`) currently stores **`errors: allErrors`** unbounded! If a 30,000-row upload has 20,000 invalid rows, `summary_json` becomes a `5–15 MB` JSONB blob toasted into Postgres! | Indexes `(uploaded_by_id, created_at)`, `(target_admin_id, created_at)`, `(status)` are adequate since batch count stays low (`10s–1,000s`). |
| 10 | **`customer_import_rows`** (`CustomerImportRow`) | Row-level staging & rollback archive (`raw_data`, `previous_data`, `errors_json` JSONB per row). Already `5.7 MB` for 10,000 preview rows + 328 rows. | Storing full `raw_data` JSONB + `previous_data` JSONB on **every row of every preview** causes table bloat (`~550 bytes/row` + indexes; 100k imported rows = `~60+ MB` per upload, including failed previews never confirmed!). | Index `(batch_id, action)` and `(matched_customer_id)` exist. Needs retention/cleanup policy for abandoned `PREVIEW` batches and/or only persisting `ARCHIVE`/`UPDATE` `previous_data` snapshots on confirm. |
| 11 | **`audit_logs`** (`AuditLog`) | Polymorphic append-only log (`entity_type`, `entity_id`, `old_values`, `new_values`, `metadata`). | `actor_id` nullable (`ON DELETE SET NULL`), JSONB payloads. | Indexes `(entity_type, entity_id, created_at)`, `(actor_id, created_at)`, `(created_at)` match every query (`audit.routes.ts`, `getCustomerAuditHistory`). Note: every single Excel row edit/create inside `recordAuditLog` or payment inserts creates an audit row; at 5M+ payments, `audit_logs` will grow alongside `payments` (`BRIN` or retention/partitioning needed at P2). |

---

## 3. Phase 2: Index Optimization

### 3.1 Existing Index Inventory (`cable_tv_db` / `cable_tv_bench_audit`)

- **Customers (`7` indexes):** `pkey`, `(locality_id, is_archived, status)`, `(admin_id, is_archived, status)`, `(normalized_name)`, `(ph_number)`, `(network_id)`, `(pack_name)`.
- **CustomerVcNumber (`3` indexes):** `pkey`, `UNIQUE(vc_number)`, `(customer_id)`.
- **Payments (`6` indexes):** `pkey`, `UNIQUE(idempotency_key)`, `(customer_id, payment_date)`, `(collector_id, payment_date)`, `(admin_id, payment_date)`, `(is_reversed, payment_date)`.
- **Users / Localities / AdminLocalities (`11` indexes):** `users(pkey, email, phone, (role, is_active), parent_admin_id)`, `localities(pkey, normalized_name, is_active, area_id)`, `admin_localities(pkey, (admin_id, locality_id), locality_id)`.

### 3.2 Redundant or Underutilized Indexes Observed

| Index | Issue | Action |
|---|---|---|
| `customers_normalized_name_idx` | Defined on `normalized_name`, **never used by `listCustomers`**, which searches `user_name ILIKE '%...'` and orders by `user_name`. | Either switch `listCustomers` search/sort to `normalized_name` (and drop/replace with `pg_trgm` GIN) or remove if covered by composite sort index. |
| `areas_name_key` | Duplicates uniqueness guarantee of `areas_normalized_name_key` with stricter casing sensitivity. | Keep or consolidate onto `normalized_name`. |

### 3.3 Recommended Index Additions & Modifications

> **Column Ordering Principle:** Equality filters first (`locality_id`, `is_reversed = false`, `admin_id`), then range or sort keys (`payment_date`, `user_name`), then `INCLUDE (...)` covering columns for index-only scans.

| Target Table | Recommended Index Definition | Queries Improved | Why Column Order Matters | Write Overhead & Necessity |
|---|---|---|---|---|
| **`customers`** | `CREATE INDEX customers_active_locality_name_idx ON customers (locality_id, user_name) INCLUDE (id, ph_number, vc_number_1, price, status) WHERE is_archived = false;` | `GET /customers?localityId=...` paginated listing & sorting by `user_name` | Equality `locality_id` narrows to 1 locality slice, pre-sorted by `user_name` so `LIMIT 20 OFFSET N` skips full-locality `quicksort` (eliminates the `869`-buffer sort seen in `EXPLAIN ANALYZE`). Partial `WHERE is_archived = false` keeps archived rows out of index. | Low (~5–8% on customer writes, rare compared to reads). **Highly Necessary (P0/P1).** |
| **`customers`** | `CREATE INDEX customers_active_admin_name_idx ON customers (admin_id, locality_id, user_name) WHERE is_archived = false;` | Admin-scoped customer list across their localities | Supports `admin_id = ?` + optional `locality_id` ordered by `user_name`. Covers `OR admin_id IS NULL` when split via `UNION ALL` or filtered cleanly. | Low on customer table. **Recommended (P1).** |
| **`customers`** | `CREATE EXTENSION IF NOT EXISTS pg_trgm;` + `CREATE INDEX customers_search_trgm_idx ON customers USING gin (user_name gin_trgm_ops, ph_number gin_trgm_ops, vc_number_1 gin_trgm_ops, vc_number_2 gin_trgm_ops, network_id gin_trgm_ops);` (or expression concat index / individual GINs) | `GET /customers?q=...` `ILIKE '%term%'` across name, phone, VC, network ID | Regular B-tree cannot match leading `%` wildcards (`Seq Scan` in `EXPLAIN ANALYZE`: `37.77 ms` on 30k rows -> `~1.2s` at 1M rows). Trigram GIN turns `%term%` into fast bitmap index scans for terms `>= 3` chars. | Moderate write overhead on GIN updates (~15–20% on `customers` bulk inserts, negligible on single customer edits; bulk imports should batch/rely on `maintenance_work_mem`). **Essential for search at >=30k–1M rows (P0/P1).** |
| **`customers`** | `CREATE INDEX customers_active_loc_pack_idx ON customers (locality_id, pack_name, status) WHERE is_archived = false;` | Filtered listing (`localityId` + `packName` + `status`) & locality expected-revenue `GROUP BY` | Equality on `(locality_id, pack_name, status)` beats intersecting 2 separate single-column indexes (`customers_pack_name_idx` + `locality`). Can replace `customers_pack_name_idx`. | Very low (replaces `customers_pack_name_idx`). **Recommended (P1).** |
| **`payments`** | `CREATE INDEX payments_valid_date_covering_idx ON payments (payment_date) INCLUDE (amount, admin_id, collector_id, customer_id, payment_mode) WHERE is_reversed = false;` | Super Admin Dashboard, Daily/Weekly/Monthly reports, Admin reports | Notice `EXPLAIN ANALYZE` on 100k payments scanned `1,775` heap buffers because `(is_reversed, payment_date)` lacked `amount/admin_id`. Putting `WHERE is_reversed = false` + `payment_date` key + `INCLUDE (...)` enables **Index-Only Scans** with zero heap fetches once vacuumed! | Moderate (only indexes non-reversed rows; ~98% of rows, 1–2ms overhead on low-volume payment writes). **Critical for Dashboard/Reports at 100k–5M rows (P0).** |
| **`payments`** | `CREATE INDEX payments_valid_admin_date_covering_idx ON payments (admin_id, payment_date) INCLUDE (amount, collector_id, customer_id) WHERE is_reversed = false;` | Admin Dashboard, Collections list by Admin, `payments.service.ts` admin summary | `admin_id = ?` narrows to one admin before scanning `payment_date` range; `INCLUDE` avoids heap visits. Can replace `(admin_id, payment_date)`. | Same net index count if replacing existing `payments_admin_id_payment_date_idx`. **High value (P0/P1).** |
| **`payments`** | `CREATE INDEX payments_valid_collector_date_covering_idx ON payments (collector_id, payment_date) INCLUDE (amount, customer_id) WHERE is_reversed = false;` | Worker Dashboard (`todayAgg`, `monthAgg`, `rangeAgg`), Worker collection filter, Worker report | `collector_id` first isolates 1 worker's rows before scanning dates, plus `INCLUDE (amount)` enables Index-Only Scan for sums/counts. Replaces `payments_collector_id_payment_date_idx`. | Zero net extra indexes if replacing `payments_collector_id_payment_date_idx`. **High value (P1).** |
| **`payments`** | `CREATE INDEX payments_valid_cust_date_idx ON payments (customer_id, payment_date DESC) INCLUDE (amount) WHERE is_reversed = false;` | Per-customer period sum (`computePaymentSnapshot` in `listCustomers`, `getCustomerById`, `recordPayment`) | `customer_id = ?` or `ANY(...)` + `payment_date` range + `INCLUDE (amount)` computes customer paid totals strictly from index pages without reading heap tuples. Replaces `payments_customer_id_payment_date_idx`. | Zero net extra indexes if replacing old index. **High value (P1).** |
| **`payments`** | Optional `locality_id` column + `(locality_id, payment_date) WHERE is_reversed = false INCLUDE (amount)` | Locality reports & locality collection summaries without joining `customers` | Prevents 1M+ payment joins back to `customers`. | Low; **P2** migration when scaling past 500k–1M payments. |
| **`users` & `admin_localities`** | Existing indexes `(role, is_active)`, `(parent_admin_id)`, `UNIQUE(admin_id, locality_id)` | Workers by admin, assigned localities, auth | Already optimal column order (`admin_id` leading in unique constraint serves `getAccessibleLocalityIds`). | Keep as-is; add `WHERE deleted_at IS NULL` only if deleted user volume grows significantly (unlikely). |

---

## 4. Phase 3: Customer VC Number Structure Evaluation

### Design Under Review
`customers` stores `vc_number_1` and `vc_number_2` directly, while `customer_vc_numbers` stores normalized distinct `(customer_id, vc_number)` pairs with a global `UNIQUE(vc_number)` constraint.

### Evaluation Matrix

| Criterion | Observed Evidence / Assessment |
|---|---|
| **Unique Constraint Correctness** | **Excellent.** Standard SQL constraints on `customers(vc_number_1)` and `customers(vc_number_2)` cannot reject `Customer B.vc_number_1 = Customer A.vc_number_2` without triggers or exclusion constraints, while `customer_vc_numbers.vc_number` `UNIQUE` enforces cross-column uniqueness globally at the database level while cleanly permitting `VC_1 == VC_2` on the same customer via single-row deduplication (`deduplicateCustomerVcs`). |
| **Point Lookup Speed** | **Measured `0.029 ms`** (`3` shared buffer hits) on 48,000 rows via `customer_vc_numbers_vc_number_key`. |
| **Search Query Usage** | **Critical Gap.** `listCustomers` ignores `customer_vc_numbers` entirely and scans `customers.vc_number_1 ILIKE '%q%' OR customers.vc_number_2 ILIKE '%q%'` (`37.77 ms` full `Seq Scan` at 30k rows). |
| **Write & Update Overhead** | **Critical Bottleneck During Imports.** `syncCustomerVcNumbers` executes `findMany` + `deleteMany` + `createMany` (3 round trips) *per single customer* inside `confirmCustomerImport`. Deleting and re-inserting unchanged VC rows during `UPDATE` imports generates dead tuples and B-tree page churn. |
| **Consistency Between Tables** | Both tables live in the same Postgres ACID transaction when edited via `updateCustomer`, `createCustomer`, or `confirmCustomerImport`. Only **soft-archived** customers keep their VC rows in `customer_vc_numbers`, intentionally blocking accidental reuse unless `REPLACE` updates them (note: `previewCustomerImport` flags conflict if VC belongs to an archived customer outside scope—verify business expectation if an old archived customer's box is reissued). |

### Recommendation
**Keep the `customer_vc_numbers` table** — it is the cleanest, most maintainable relational design in PostgreSQL + Prisma for cross-column uniqueness without complex triggers. **Optimize how it is queried and written:**
1. In `listCustomers` (`customers.service.ts`), when `q` looks like a VC/code or exact prefix, resolve matching `customerId`s via `customer_vc_numbers` (`startsWith` or `pg_trgm` on `vc_number`) or cover `vc_number_1` & `vc_number_2` with `pg_trgm` GIN indexes.
2. In `syncCustomerVcNumbers`, skip `deleteMany`/`createMany` when existing VCs already match target VCs (diff-based sync), and during bulk Excel imports replace per-row calls with set-based SQL `INSERT ... ON CONFLICT DO NOTHING` / `DELETE` chunks.

---

## 5. Phase 4: Node.js & Prisma Query Performance Audit

Query counts below were **directly measured** via Prisma query event instrumentation on the isolated 30,000-customer / 100,000-payment benchmark database (`cable_tv_bench_audit`). Note that every authenticated endpoint first executes `1` `users` lookup in `authenticate` middleware (plus `1` `admin_localities` lookup inside `getAccessibleLocalityIds` for Admin/Worker roles).

### 5.1 Major Endpoints Audit

#### A. `GET /api/dashboard` (`getSuperAdminDashboard` / `getAdminDashboard` / `getWorkerDashboard`)
1. **Current Query Pattern (`dashboard.service.ts:23-435`):**
   - **Super Admin:** Runs `9` queries, including `prisma.customer.findMany({ where: { isArchived: false } })` (fetches all 30,000 rows), `prisma.payment.findMany` for the range (fetches all ~25,000+ payments), and `prisma.payment.findMany` for the trailing 6 months (fetches all 100,000 payments!) into JS, iterating everything in Node.js `Map`s.
   - **Admin:** Runs `7` queries, loading all customers in assigned localities + all payment rows in range into JS `Map`s.
2. **Measured Performance Issue:**
   - Single request Super Admin Dashboard: **`886.01 ms` HTTP (`151 ms` DB, `~735 ms` Node.js serialization & loops)**.
   - Admin Dashboard at `50` concurrency: **`1,459.82 ms` avg, `1,470.17 ms` max, `399%` CPU**, `34.23 RPS`.
   - At 500k customers / 1M+ payments, `findMany` will OOM Cloud Run containers (`512 MB–1 GB` default RAM)!
3. **Recommended Optimization:**
   Push all counts, sums, daily/monthly buckets, admin totals, and locality paid/unpaid/partial classification down to PostgreSQL using `$queryRaw` CTEs / `SUM` / `COUNT` / `GROUP BY` + `date_trunc`. Only fetch small summary result sets (`10` locality rows, `5` admin rows, `30` daily buckets, `6` monthly buckets).
4. **Improved Query Example (PostgreSQL CTE):**
```sql
WITH customer_period AS (
  SELECT
    c.id,
    c.locality_id,
    c.status,
    CASE WHEN c.status = 'ACTIVE' THEN c.price ELSE 0 END AS expected_amt,
    COALESCE(SUM(p.amount), 0) AS paid_amt
  FROM customers c
  LEFT JOIN payments p
    ON p.customer_id = c.id
   AND p.is_reversed = false
   AND p.payment_date BETWEEN $1 AND $2
  WHERE c.is_archived = false
    AND c.locality_id = ANY($3::uuid[])
  GROUP BY c.id, c.locality_id, c.status, c.price
)
SELECT
  l.id AS locality_id,
  l.name AS locality_name,
  COUNT(cp.id)::int AS customer_count,
  COALESCE(SUM(cp.expected_amt), 0)::float8 AS expected_amount,
  COALESCE(SUM(cp.paid_amt), 0)::float8 AS collected_amount,
  COUNT(*) FILTER (WHERE cp.status = 'ACTIVE' AND cp.paid_amt >= cp.expected_amt)::int AS paid_count,
  COUNT(*) FILTER (WHERE cp.status = 'ACTIVE' AND cp.paid_amt > 0 AND cp.paid_amt < cp.expected_amt)::int AS partial_count,
  COUNT(*) FILTER (WHERE cp.status = 'ACTIVE' AND cp.paid_amt = 0)::int AS unpaid_count
FROM localities l
LEFT JOIN customer_period cp ON cp.locality_id = l.id
WHERE l.id = ANY($3::uuid[])
GROUP BY l.id, l.name
ORDER BY l.name ASC;
```

#### B. `GET /api/reports/summary` (`reports.service.ts:33-322`)
1. **Current Query Pattern:**
   - `daily` / `weekly` / `monthly`: `prisma.payment.findMany` loads **every payment row** in the date range + `customer: scopedLocalityWhere` join, then loops in Node.js with `dayjs()` formatting!
   - `locality` & `outstanding`: Loads all localities + ALL non-archived customers into Node.js, builds a huge `customerId: { in: [...] }` array (up to 30,000+ bind parameters; PostgreSQL bind limit is 32,767/65,535 — **will crash with Prisma bind-variable overflow beyond ~32,767 customers!**), then calls `payment.groupBy` and filters `outstanding > 0` in Node.js!
   - `customer_history`: `take: 1000` (bounded, good, though missing pagination cursor/offset if >1000 exist).
2. **Measured Performance Issue:**
   - `Daily Report`: `214.5 ms` single (`17 ms` DB, `~198 ms` Node.js `dayjs` overhead) -> **`5,646 ms` avg (`5,873 ms` p99) at 50 concurrency, `861.9 MB` RSS, `8.85 RPS`!**
   - `Locality Report`: **`450.96 ms`**, `74 ms` DB. `Outstanding Report` (Admin): **`220.52 ms`**.
   - **Latent crash bug:** Sending `>32,767` IDs in `customerId: { in: custIds }` breaks PostgreSQL's extended query protocol `Int16` parameter limit!
3. **Recommended Optimization:**
   Use PostgreSQL `date_trunc('day'|'week'|'month', payment_date)` for time-series reports, SQL `JOIN + GROUP BY` for `locality` & `outstanding` (with `HAVING` filter in SQL for `outstanding > 0`, plus pagination on `outstanding` JSON preview!), and eliminate all massive `IN (custIds)` arrays.

#### C. `GET /api/customers` & `GET /api/customers/grouped-by-locality` (`customers.service.ts:100-322`)
1. **Current Query Pattern:**
   - `getCustomersGroupedByLocality`: Loads **every customer `{ id, status, price }`** for every locality, constructs `allCustomerIds` (30,000+ UUIDs!), and executes `payment.groupBy({ where: { customerId: { in: allCustomerIds } } })`! Took **`507.9 ms`** for SuperAdmin at 30k customers and will **crash once active customers exceed ~32,767**!
   - `listCustomers` without `paymentStatus`: Executes paginated `findMany` (`take: limit`), `count(where)`, and `payment.groupBy` for only the 20 page IDs (`27–67 ms`). Good pattern, **except**:
     - Search `q` forces 5-way `ILIKE '%q%'` `Seq Scan` (`37.77 ms` SQL / `548 ms` avg at 50 concurrency).
     - `count(where)` runs on every page scroll (including `q` scans).
   - `listCustomers` **with** `paymentStatus` (`PAID` / `PARTIAL` / `UNPAID`): Loads **ALL** matching customers into Node.js (`allMatching`), passes `allIds` into `IN (...)`, computes status in JS, filters in JS, then slices in JS (`121.44 ms` even within 1 locality of 3,000 rows; crashes past 32k total rows!).
2. **Recommended Optimization:**
   - Replace `getCustomersGroupedByLocality` JS loop with a single SQL `CTE` aggregation (`LEFT JOIN payments ... GROUP BY`).
   - Replace `paymentStatus` JS filtering with SQL `HAVING` pagination (`LIMIT/OFFSET` + `COUNT(*) OVER()`).
   - Add `pg_trgm` GIN indexes for `ILIKE '%...'` search, or route numeric/VC queries (`^[A-Z0-9-]+$`) through `customer_vc_numbers` / prefix match when appropriate.
   - Cache `getAccessibleLocalityIds(actor)` briefly (or fetch once via `prisma` alongside user auth in `authenticate` for Admin/Worker!) to save `1` extra DB query on every API call.

#### D. `POST /api/payments` (`payments.service.ts:14-133`)
1. **Current Query Pattern:** Measured **`16` SQL queries** (`14.45 ms` total):
   - `authenticate` (`users`) + `getAccessibleLocalityIds` (`admin_localities`) + `customer.findUnique` (with `adminLocalities` join) + `payment.findUnique(idempotencyKey)` + `BEGIN` + `payment.create` (which runs INSERT + extra SELECT joins for `customer`, `collector`, `admin`) + `payment.aggregate` + `auditLog.create` + `COMMIT`.
2. **Assessment:** Latency is fast even under 50 concurrent workers (`94.77 ms` avg, `503.28 RPS`, `0` errors), **however** `16` queries per payment creates high connection hold-time under Serverless/Neon network RTT (`~5–15 ms` per RTT * 12+ sequential round trips = `60–180 ms` network RTT overhead in Cloud Run -> Neon!).
3. **Recommended Optimization:**
   - Eliminate redundant `customer.findUnique` relations when `actor.role !== 'SUPER_ADMIN'`.
   - Select only required `collector`/`customer` scalar fields inside `payment.create` instead of 3 nested `include`s.
   - Consider running the post-payment period `snapshot` aggregate only if requested, or compute inside the same SQL CTE / returned query; move non-critical `auditLog` or keep single-statement SQL where feasible (cut round trips from `16` to `6–7`).

#### E. `GET /api/payments` (`payments.service.ts:187-270`)
1. **Current Query Pattern:** Measured **`10` queries** (`72.54 ms`, `61 ms` DB):
   - Includes `auth` + `accessibleIds` + optional `worker` validation + `findMany(take: 50)` + `count(where)` + `aggregate(where)` + separate relational selects.
2. **Recommended Optimization:** Replacing `payments_is_reversed_payment_date_idx` / `(admin_id, payment_date)` with partial covering indexes (`WHERE is_reversed = false`) and using `Promise.all` on `count` + `aggregate` combined (`SELECT COUNT(*), COALESCE(SUM(amount) FILTER (WHERE NOT is_reversed), 0)`) drops query count cleanly.

#### F. `GET /api/workers` (`workers.service.ts:16-97`) & `GET /api/localities` (`localities.service.ts:43-93`)
- **`listWorkers`**: Clean paginated pattern (`findMany` + `count` + single `groupBy` for page worker IDs). Only issue: `groupBy` scans without `INCLUDE (amount)` on `(collector_id, payment_date) WHERE is_reversed = false`.
- **`listLocalities`**: Uses `_count: { select: { customers: { where: { isArchived: false } } } }` — generates correlated subqueries per locality. Fine for 10–100 localities, should convert to single `LEFT JOIN customers ... GROUP BY locality_id` if locality count grows past ~200.

---

## 6. Phase 5: Customer List & Pagination Scalability (30k -> 1M)

### Measured & Projected Scaling

| Dataset Size | Current Offset (`LIMIT 20` w/ locality filter) | Current `ILIKE '%q%'` Search | Current `paymentStatus` Filter |
|---|---|---|---|
| **30,000** (Measured) | `27.5 ms` HTTP (p150), `7.27 ms` DB (`869` buffers sorted) | `37.77 ms` DB (`Seq Scan`), `548 ms` avg @ 50c | `121.44 ms` (single locality of 3k rows) |
| **100,000** (Estimated) | `~15–25 ms` DB w/ locality (linear sort growth if locality has 10k+ rows); `>40 ms` unfiltered deep pages | `~120–160 ms` DB (`Seq Scan` scales `O(N)`); collapses under concurrency | **Fails past 32,767 total matches** (`IN (...)` parameter limit) + Node heap spike |
| **500,000** (Estimated) | Deep `OFFSET` scans (`OFFSET 10000+`) waste hundreds of ms sorting & discarding | **`~600–800 ms` DB `Seq Scan`** per keystroke | Broken without SQL `HAVING` rewrite |
| **1,000,000** (Estimated) | Unfiltered `OFFSET` multi-second; `COUNT(*)` costs ~100–300 ms per page | **`~1.2–2.0 s` `Seq Scan`** -> connection pool exhaustion | Broken |

### Pagination & Search Strategy for React Native (`FlatList`)
1. **Use Keyset (Cursor) Pagination for Infinite Scroll (`onEndReached`), Keep Offset Only as Fallback for Page Jumps:**
   - React Native customer lists scroll continuously (`FlatList` `onEndReached`). Switching from `OFFSET (page - 1) * limit` to keyset cursor `(lastNormalizedName, lastId)` (`WHERE (user_name, id) > ($1, $2) ORDER BY user_name ASC, id ASC LIMIT 20`) makes page 1 and page 5,000 identically **`O(log N)` (`< 2 ms`)** using `(locality_id, user_name, id) WHERE is_archived = false`!
2. **Eliminate Unfiltered Exact `COUNT(*)` on Every Scroll Page:**
   - Fetch `limit + 1` rows (`21` rows) to determine `hasNextPage` cleanly with **zero `COUNT(*)` scan**. Only run `COUNT(*)` on page 1 or when filters change (with locality badge counts provided by `grouped-by-locality`).
3. **Require `q.trim().length >= 2` (or `>= 3` for trigram GIN) + Debounce `300 ms` on React Native `SearchBar`:**
   - Prevents single-character `%a%` full-table scans on live typing while allowing instant prefix/trigram index hits.
4. **Payload Size:** Keep list projections minimal (`id`, `userName`, `phNumber`, `vcNumber1`, `vcNumber2`, `packName`, `price`, `status`, `locality`, payment snapshot) — already reasonably compact (~`400 bytes/customer`, ~`8 KB` per 20-item page), though removing unused timestamps (`createdAt`, `updatedAt`, `isArchived`, `slNo`) saves ~30% JSON bytes.

---

## 7. Phase 6: Payment Data Scalability (100k -> 10M)

| Payment Volume | Projected Table + Index Size | Current Behavior | Required Optimization |
|---|---|---|---|
| **100,000** (Measured) | `32 MB` (`15 MB` heap, `17 MB` indexes) | Monthly/Daily reports fetch 25k–30k rows into JS (`5.6s` @ 50c). `EXPLAIN` SQL aggregate = `10.30 ms`. | Move aggregations to SQL + partial covering indexes (`WHERE is_reversed = false INCLUDE (amount)`). |
| **1,000,000** (Estimated) | `~320 MB` (`~150 MB` heap, `~170 MB` indexes) | 6-month Super Admin dashboard `findMany` loads ~1M rows into Node.js -> **Node OOM crash (`>1.5 GB`)**. | **SQL aggregations + partial covering indexes handle 1M rows cleanly (`~30–120 ms` cold/warm without partitioning).** |
| **5,000,000** (Estimated) | `~1.6 GB` total (`~850 MB` indexes) | Global `payments` B-tree indexes start exceeding Neon free/starter shared RAM (`256 MB–1 GB`), causing disk IOPS thrashing on index updates & date scans. | Introduce **Monthly or Quarterly Declarative Range Partitioning** on `payments(payment_date)` (or Yearly at 5M, Monthly at 10M+) + roll-up monthly summary table for historical closed months. |
| **10,000,000** (Estimated) | `~3.2+ GB` total | Unpartitioned B-tree maintenance (`idempotency_key`, 4+ composite indexes) degrades writes; VACUUM/ANALYZE becomes heavy. | **Range Partitioning on `payment_date` (`RANGE (payment_date)`)** keeps active month partition (`~150–300k` rows, `< 50 MB`) hot in RAM; note `UNIQUE(idempotency_key)` must either become `(idempotency_key, payment_date)` or move to a lightweight short-TTL/separate idempotency table. |

**Partitioning Verdict:** **Do NOT partition during the 30k-customer / 100k-payment pilot.** Partitioning adds composite-PK/unique-key complexity in Prisma (`idempotency_key` & `payment_reversals.payment_id` FK constraints require partition key inclusion). Wait until `payments` crosses **3M–5M rows** or active-month index footprint exceeds Neon compute RAM.

---

## 8. Phase 7: Excel Import Performance (`1k` -> `100k` Rows)

### Measured Benchmark vs Projected Scale

| Excel Size | Measured Preview | Measured Confirm | Observed Bottleneck |
|---|---|---|---|
| **1,000 rows** | **`1,666.1 ms`** (`200 OK`) | **`2,509.6 ms`** (`200 OK`) | Loads ExcelJS DOM + full `customerVcNumber` & `customer` tables, then runs ~4,000 sequential per-row queries inside `$transaction`. |
| **10,000 rows** | **`2,478.6 ms`** (`200 OK`) | **`5,147.7 ms` — `500 FAILED (P2028)`** | Exceeds Prisma default `5,000 ms` interactive transaction timeout and rolls back. |
| **30,000 rows** (Est.) | `~7–15 s` + high Node heap (`~250+ MB` for ExcelJS DOM + 30k `CustomerImportRow` JSONBs + `summary_json` errors) | **Guaranteed `P2028` Timeout (`~60–120 s` needed row-by-row)** | Completely unusable unless batch/set-based. |
| **100,000 rows** (Est.) | Memory spike `>500 MB–1 GB` (`ExcelJS` full workbook in `memoryStorage` + `customer_import_rows` JSONB payload); HTTP request timeout (`>60 s` Cloud Run / client) | **Impossible row-by-row** | Requires streaming parser + SQL staging / `UNNEST` bulk DML + background job pattern. |

### Root Causes in `imports.service.ts` & `imports.excel.ts`
1. **Unbounded Preview DB Loads (`imports.service.ts:106-126`):** `previewCustomerImport` loads **every row** of `customer_vc_numbers` and (in `APPEND` or `ALL` scope) **every row** of `customers` with locality join! Instead of loading 30k–100k existing customers into Node, query ONLY `customer_vc_numbers WHERE vc_number = ANY($fileVcs)`.
2. **Row-by-Row N×4 Writes in `confirmCustomerImport` (`imports.service.ts:522-635`):** Inside `$transaction`:
   - `findOrCreateLocalityByName` (cached in JS Map — good)
   - `tx.customer.create` / `tx.customer.update` (1 query/row)
   - `syncCustomerVcNumbers` -> `findMany` + `deleteMany` + `createMany` (3 queries/row!)
   - `tx.customerImportRow.update` (1 query/row — even for inserts just to backfill `matchedCustomerId`!)
   That is **5 queries × 10,000 rows = 50,000 sequential round trips** inside one open transaction!
3. **Full Workbook Memory Buffering (`multer.memoryStorage` + `ExcelJS.Workbook.xlsx.load`):** Holds compressed `.xlsx` + full uncompressed XML DOM + parsed array + JSONB `createMany` simultaneously.
4. **`summaryJson.errors` Bloat:** Serializing all row errors into `customer_import_batches.summary_json` inflates DB row size when errors are large; errors are already stored per-row in `customer_import_rows.errors_json` (or cap `summary_json` preview errors to e.g. `500` rows while reading full errors from `customer_import_rows` for Excel download).

### Recommended Bulk Import Architecture (Atomicity Guaranteed)
1. **Preview Phase:**
   - Stream `.xlsx` via `ExcelJS.stream.xlsx.WorkbookReader` (from disk temp file rather than `memoryStorage` for files `>2 MB`).
   - Collect the uploaded file's normalized VCs into a `Set<string>`, then query **only intersecting VCs** via SQL `WHERE vc_number = ANY($1::text[])` instead of fetching the entire database!
   - Write `customer_import_rows` in chunks of `2,000–5,000` rows (`createMany`).
2. **Confirm Phase (Set-Based SQL inside Explicit Transaction Timeout `timeout: 60000` or Staging Bulk `UNNEST`):**
   - Resolve & insert any new localities once upfront (`INSERT ... ON CONFLICT (normalized_name) DO NOTHING`).
   - Re-verify VC conflicts in 1 set-based SQL check.
   - Insert new customers in chunks of `2,000–5,000` via single multi-row SQL (`INSERT INTO customers (...) SELECT ... FROM UNNEST(...) RETURNING id, ...`) or `createMany` with pre-generated UUIDs (`crypto.randomUUID()`), so `customer_vc_numbers` can be bulk-inserted in the same chunk with `createMany` (`1` query per 2,000 VCs instead of `6,000` queries!).
   - Bulk-update changed customers & bulk-archive removed customers via `UPDATE ... FROM UNNEST(...)` instead of 1 query per customer.
   - Expected result: **10,000 rows confirm drops from failed `>5,000 ms` to `< 800–1,500 ms`**, and **30,000 rows completes in `< 4–5 s`** cleanly inside a single atomic ACID transaction! (For **100,000+ rows**, offload confirm to an asynchronous Cloud Run Worker / Cloud Tasks job returning `202 Accepted` with batch polling status.)

---

## 9. Phase 8: PostgreSQL & Connection Pooling (Neon + Google Cloud Run)

### Findings in Current Setup
- `src/config/prisma.ts` instantiates `new PrismaClient(...)` using `DATABASE_URL` with **no explicit pool limits, timeouts, or Neon pooler separation**.
- `pg_settings` on local Postgres shows `statement_timeout = 0` (infinite) and `idle_in_transaction_session_timeout = 0` (infinite). Default Prisma `connection_limit` is `num_cpus * 2 + 1` per Node container (e.g., `3–5` on 1–2 vCPU Cloud Run containers, or `9+` on 4 vCPU).

### Cloud Run + Neon Risks Without Configuration
1. **Connection Exhaustion During Auto-Scaling:** If Cloud Run scales to `10` instances × `9` Prisma connections = `90` direct connections, Neon free/launch computes (typically `100` direct connections or tight pooled limits depending on tier) can hit `FATAL: remaining connection slots are reserved` or degrade CPU context-switching. **More connections != faster** when queries are CPU/IOPS-bound.
2. **Prisma `migrate deploy` Failing Through PgBouncer:** Neon's pooled URL (`-pooler...neon.tech`) uses PgBouncer in **transaction pooling mode**, which breaks Prisma Migrate advisory locks unless `DIRECT_URL` is configured in `schema.prisma`.
3. **Runaway Report Queries Holding Connections:** Without `statement_timeout`, heavy multi-second reports (`5.8s` at 50c) pile up connections and trigger Cloud Run timeouts / Neon compute spikes.

### Recommended Settings

#### A. Pilot Configuration (5–20 Workers, ~30k Customers, 1–2 Cloud Run Instances)
- **Neon Connection Strings:**
  - `DATABASE_URL` (Runtime app): Neon **Pooled** URL (`-pooler`) with `?sslmode=require&pgbouncer=true&connection_limit=5&pool_timeout=15&connect_timeout=10`
  - `DIRECT_URL` (Schema `directUrl = env("DIRECT_URL")` for `prisma migrate`): Neon **Direct** URL (non-pooler).
- **Cloud Run Service Settings:**
  - `CPU`: `1 vCPU` (allocate CPU always during requests; `2 vCPU` if heavy Excel imports run inline).
  - `Memory`: `512 MiB` (after optimizing reports/imports to SQL/streaming; `1 GiB` safely handles spikes).
  - `Concurrency` (`max-requests-per-container`): `40–80` (default 80 works well once Node loops move to PostgreSQL!).
  - `Min Instances`: `1` during business hours (or `0` to minimize cost, accepting `1–2 s` Cloud Run + Neon wake-up cold start on first morning request).
  - `Max Instances`: Cap at `5` during pilot (`5 × 5 = 25` Prisma app connections through PgBouncer).
- **PostgreSQL Session Timeouts (set at DB/role level or connection startup):**
  - `statement_timeout = '15000'` (`15 s` — prevents stuck queries from tying up pools)
  - `idle_in_transaction_session_timeout = '10000'` (`10 s` — auto-kills leaked interactive transactions)
  - `lock_timeout = '5000'` (`5 s` — fails fast on lock contention instead of queuing entire pool)

#### B. Growth Configuration (100k–1M Customers, Multiple Admins/Workers)
- Upgrade Neon compute to keep active `customers` + hot `payments` B-trees in RAM (`1–4 GB+` shared/effective cache), raise `work_mem` cautiously (`8–16 MB` per session for `HashAggregate`/sorts), cap per-container `connection_limit=5` across Cloud Run instances (`max_instances=10–15` -> `50–75` pooled app connections), and move 30k–100k Excel confirms + heavy `.xlsx` exports out of synchronous HTTP handlers into background tasks.

---

## 10. Phase 9: Dashboard & Reporting Performance

- **Current State:**
  - `Worker Dashboard` (`dashboard.service.ts:346-435`) already uses Prisma `aggregate` + `groupBy` for worker stats (`49.71 ms`, `29 ms` DB), EXCEPT it still fetches all customer `{ id, price, status }` rows for the locality (`customers.findMany`) to compute `paidCustomers` vs `pendingCustomers`.
  - `Admin Dashboard`, `Super Admin Dashboard`, `daily`/`weekly`/`monthly` reports, `locality` report, and `outstanding` report fetch raw rows into Node.js.
  - `worker` report (`reports.service.ts:153-162`) and `admin` report (`reports.service.ts:101-106`) already use `prisma.payment.groupBy` (`16.24 ms` HTTP / `7 ms` DB!), proving how fast PostgreSQL aggregation is compared to JS loops (`214.5 ms` for `daily`, `886 ms` for SuperAdmin dashboard).
- **Recommended Strategy:**
  - **Pilot (`< 500k` payments):** Convert every dashboard endpoint and report (`daily`, `weekly`, `monthly`, `locality`, `outstanding`) to direct PostgreSQL `SUM`/`COUNT`/`GROUP BY` aggregations + partial covering indexes (`WHERE is_reversed = false`). **Do not add Redis caches or materialized summary tables yet** — PostgreSQL covering-index scans execute in **`~10–40 ms`** with real-time accuracy (workers immediately see collected payments reflected on dashboards without cache invalidation bugs!).
  - **Larger Scale (`> 1M–5M` payments):** Introduce incremental monthly summary tables (`monthly_locality_stats`, `daily_collector_stats`) or PostgreSQL Materialized Views refreshed on schedule for historical months, while still querying current-month live data directly.

---

## 11. Phase 10: Isolated Performance Benchmark Results

**Environment:** Isolated PostgreSQL `19.0` database `cable_tv_bench_audit` on `127.0.0.1:5433` (created purely for benchmarking, seeded cleanly in `6.13 s`, then dropped — `cable_tv_db` remained untouched).  
**Synthetic Dataset:** `30,000` customers, `48,000` VC rows in `customer_vc_numbers`, `100,000` payments (25k current month, 2% reversed), `20` workers, `5` admins, `10` localities, `1` Super Admin.

### 11.1 Single-Request Query Count & DB Time Breakdown *(Measured)*

| Endpoint / Action | HTTP Status | Total HTTP (ms) | SQL Queries Executed | Total DB Time (ms) | Slowest Query (ms) |
|---|---:|---:|---:|---:|---:|
| Customer list p1 (Admin, 1 locality) | `200` | `67.07` | `6` | `18.0` | `8.0` |
| Customer list deep p150 (Admin, 1 locality) | `200` | `27.48` | `6` | `17.0` | `8.0` |
| Customer list + `paymentStatus=UNPAID` (Admin) | `200` | `121.44` | `5` | `27.0` | `17.0` |
| Customer search `q=RAVI` (SuperAdmin) | `200` | `45.96` | `5` | `69.0` | `36.0` |
| Customer VC search `q=VC015000` (SuperAdmin) | `200` | `52.30` | `5` | `90.0` | `47.0` |
| Customers grouped by locality (Admin 1) | `200` | `108.24` | `5` | `19.0` | `14.0` |
| **Customers grouped by locality (SuperAdmin)** | `200` | **`507.90`** | `4` | **`95.0`** | `65.0` |
| Customer detail + 25 payments (Worker 1) | `200` | `12.39` | `12` | `2.0` | `2.0` |
| Record payment (`POST /api/payments`, Worker 1) | `201` | `14.45` | **`16`** | `1.0` | `1.0` |
| Payments list (`limit=50`, Admin 1) | `200` | `72.54` | `10` | `61.0` | `25.0` |
| Daily report (SuperAdmin) | `200` | **`214.50`** | `2` | `17.0` | `17.0` |
| Monthly report (SuperAdmin) | `200` | **`198.50`** | `2` | `16.0` | `16.0` |
| Worker report (SuperAdmin, uses PG `groupBy`) | `200` | **`16.24`** | `4` | `7.0` | `7.0` |
| **Locality report (SuperAdmin)** | `200` | **`450.96`** | `4` | **`74.0`** | `54.0` |
| Outstanding report (Admin 1) | `200` | **`220.52`** | `5` | `46.0` | `31.0` |
| **Dashboard (SuperAdmin)** | `200` | **`886.01`** | `9` | **`151.0`** | `72.0` |
| Dashboard (Admin 1) | `200` | `63.39` | `7` | `42.0` | `22.0` |
| Dashboard (Worker 1) | `200` | `49.71` | `11` | `29.0` | `18.0` |

### 11.2 Concurrency Matrix (`5`, `10`, `20`, `50` Simultaneous Users) *(Measured)*

*PostgreSQL connections observed during run: `8` pre-load -> `13` total (`1` active) post-load, `0` HTTP errors across API load phases.*

| Scenario | Concurrency | Reqs | Avg (ms) | Median p50 (ms) | p95 (ms) | p99 (ms) | RPS | CPU (%) | RSS (MB) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Customer List (Admin)** | `5` | 20 | `19.85` | `16.62` | `59.62` | `59.62` | `240.80` | `207.1%` | `427.3` |
| | `10` | 40 | `25.13` | `25.31` | `35.10` | `35.16` | `385.00` | `285.9%` | `565.8` |
| | `20` | 80 | `50.16` | `48.92` | `64.11` | `70.87` | `392.66` | `261.1%` | `691.0` |
| | `50` | 200 | `100.08` | `100.25` | `118.38` | `132.50` | `491.75` | `284.2%` | `808.4` |
| **Customer Search (`q=RAVI`)** | `5` | 20 | `67.48` | `67.54` | `104.33` | `104.33` | `68.95` | `26.9%` | `424.7` |
| | `10` | 40 | `118.08` | `119.23` | `161.66` | `174.46` | `77.63` | `54.5%` | `569.1` |
| | `20` | 80 | `225.68` | `230.80` | `313.13` | `317.31` | `82.16` | `70.7%` | `693.9` |
| | `50` | 200 | **`547.81`** | `547.70` | **`864.17`** | **`933.15`** | `85.91` | `66.5%` | `804.9` |
| **VC Search (`q=VC015000`)** | `5` | 20 | `72.33` | `72.24` | `77.28` | `77.28` | `67.72` | `42.3%` | `424.9` |
| | `10` | 40 | `146.43` | `144.27` | `224.44` | `227.41` | `63.23` | `44.6%` | `578.5` |
| | `20` | 80 | `252.00` | `254.75` | `366.60` | `377.67` | `73.63` | `40.2%` | `696.8` |
| | `50` | 200 | **`627.63`** | `628.17` | **`850.67`** | **`909.17`** | `74.25` | `44.7%` | `672.0` |
| **Record Payment (Worker)** | `5` | 20 | `15.99` | `15.33` | `23.92` | `23.92` | `304.10` | `237.2%` | `425.2` |
| | `10` | 40 | `25.08` | `25.55` | `34.22` | `35.73` | `384.55` | `210.5%` | `578.9` |
| | `20` | 80 | `43.62` | `45.75` | `56.42` | `57.36` | `439.45` | `352.1%` | `697.2` |
| | `50` | 200 | `94.77` | `99.67` | `127.88` | `131.56` | `503.28` | `314.3%` | `673.9` |
| **Admin Dashboard** | `5` | 10 | `164.00` | `174.29` | `209.87` | `209.87` | `30.44` | `385.1%` | `440.0` |
| | `10` | 20 | `299.86` | `320.61` | `326.16` | `326.16` | `33.32` | `385.1%` | `682.7` |
| | `20` | 40 | `631.20` | `674.21` | `676.49` | `683.75` | `31.66` | `374.7%` | `739.1` |
| | `50` | 100 | **`1,459.82`** | `1,467.30` | `1,469.60` | `1,470.17` | `34.23` | **`399.0%`** | `749.2` |
| **Daily Report (SuperAdmin)** | `5` | 10 | `645.70` | `713.21` | `716.15` | `716.15` | `7.74` | `216.5%` | `565.5` |
| | `10` | 20 | `1,232.95` | `1,297.87` | `1,304.15` | `1,304.15` | `8.11` | `269.2%` | `790.5` |
| | `20` | 40 | `2,167.17` | `2,168.70` | `2,172.13` | `2,172.39` | `9.23` | `277.5%` | `811.4` |
| | `50` | 100 | **`5,646.32`** | `5,850.90` | **`5,872.55`** | **`5,873.05`** | **`8.85`** | `303.2%` | **`861.9`** |

*Note: Local host benchmark includes negligible network latency (~0.2 ms RTT). Over Cloud Run <-> Neon network RTT (~5–15 ms/round-trip), `16`-query endpoints such as `POST /payments` add ~80–200 ms network wait per request (estimate).*

### 11.3 Excel Import Benchmark *(Measured)*

| Rows | Preview Status | Preview Time | Confirm Status | Confirm Time | Result |
|---:|---:|---:|---:|---:|---|
| `1,000` | `200` | `1,666.1 ms` | `200` | `2,509.6 ms` | `1,000` inserted |
| `10,000` | `200` | `2,478.6 ms` | **`500`** | **`5,147.7 ms`** | **Failed `P2028`** (Prisma 5s interactive transaction timeout) |

### 11.4 PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)` Summary *(Measured)*

- **5-column `ILIKE '%RAVI%'` search (30k rows):** `Seq Scan on customers` (`37.769 ms`, `866` shared buffer hits, `26,000` rows removed by filter) + `top-N heapsort`.
- **Exact VC lookup on `customer_vc_numbers`:** `Index Scan using customer_vc_numbers_vc_number_key` (`0.029 ms`, `3` shared buffer hits, `1` row).
- **Deep offset (`page=150`, `OFFSET 2980`) in locality:** `Bitmap Index Scan` on `customers_locality_id_is_archived_status_idx` + `Sort` (`quicksort Memory: 314kB`, `869` buffers, `7.272 ms`).
- **Payment range sum grouped by `admin_id` (100k payments):** `Bitmap Heap Scan` (`1,775` buffers, `688` reversed rows filtered after heap read, `8.795 ms`).
- **Daily collection SQL aggregation (100k payments):** `HashAggregate` (`29` day buckets, `56 KB` memory, `10.303 ms` vs **`214.5 ms`** HTTP in current JS implementation!).

### 11.5 Table Storage Footprint at 30k Customers / 100k Payments *(Measured)*

| Table | Total Size | Heap Size | Index Size |
|---|---:|---:|---:|
| `payments` (100k rows) | `32 MB` | `15 MB` | `17 MB` |
| `customers` (30k rows) | `12 MB` | `6,920 kB` | `5,576 kB` |
| `customer_vc_numbers` (48k rows) | `10 MB` | `4,472 kB` | `6,096 kB` |
| `customer_import_rows` (10.3k rows) | `5,688 kB` | `4,752 kB` | `896 kB` |
| `audit_logs`, `users`, `customer_import_batches`, `localities`, `admin_localities` | `< 350 kB` each | — | — |

---

## 12. Phase 11: Prioritized Performance Optimization Plan

### P0 — Immediate (Must Fix Before or During Pilot Rollout)

1. **Rewrite `confirmCustomerImport` & `previewCustomerImport` for Bulk Operations**
   - **Existing:** Row-by-row loop inside default `5s` Prisma `$transaction` (`5` queries/row) + loading full `customers` & `customer_vc_numbers` tables in preview + saving huge `errors` array in `summary_json`.
   - **Problem:** Measured **failure (`P2028`) at 10,000 Excel rows**; 30,000-row company imports cannot succeed.
   - **Solution:** In preview, check VC conflicts only for VCs present in the file (`WHERE vc_number = ANY(...)`), batch-insert `customer_import_rows` in chunks of `2,000`, and cap `summary_json.errors` preview; in confirm, use an explicit transaction timeout + chunked `createMany` / PostgreSQL `UNNEST` bulk `INSERT`/`UPDATE`/`ARCHIVE` + batch `customer_vc_numbers` sync.
   - **Benefit:** 10k-row import executes cleanly in `< 2 s` (estimate based on PostgreSQL bulk insert throughput) and 30k-row imports succeed reliably.
   - **Files Affected:** `src/modules/customer-imports/imports.service.ts`, `src/modules/customers/customers.service.ts`.
   - **Migration Required:** No. **Existing Data Impact:** None.

2. **Move Dashboard & Report Aggregations From Node.js Into PostgreSQL**
   - **Existing:** `getSuperAdminDashboard`, `getAdminDashboard`, `generateReport` (`daily`/`weekly`/`monthly`/`locality`/`outstanding`), and `getCustomersGroupedByLocality` fetch raw customer/payment rows into JS memory and pass up to `30k+` IDs in `IN (...)`.
   - **Problem:** `Daily Report` hit **`5,646 ms` avg / `862 MB` RSS** at 50 concurrency; `SuperAdmin Dashboard` took **`886 ms`** solo; `IN (allCustomerIds)` crashes past ~32,767 customers.
   - **Solution:** Replace JS `findMany` + `Map` loops with PostgreSQL CTE / `SUM` / `COUNT` / `GROUP BY` / `date_trunc` queries (`EXPLAIN ANALYZE` measured **`10.30 ms`**).
   - **Benefit:** ~10–50x lower latency on dashboards/reports, flat Node.js memory (`< 150 MB`), eliminates 32k parameter limit failure.
   - **Files Affected:** `src/modules/dashboard/dashboard.service.ts`, `src/modules/reports/reports.service.ts`, `src/modules/customers/customers.service.ts`.
   - **Migration Required:** No. **Existing Data Impact:** None.

3. **Fix Customer Search `Seq Scan` (`pg_trgm` GIN + VC Routing) & Push `paymentStatus` Filter to SQL**
   - **Existing:** 5-column `ILIKE '%q%'` bypasses all B-tree indexes (`37.77 ms` `Seq Scan`); `paymentStatus=PAID|PARTIAL|UNPAID` loads all matching customers into Node.js.
   - **Problem:** Search latency climbs to **`548–628 ms` avg (`933 ms` p99)** at 50 concurrency; `paymentStatus` filter fails past 32k customers.
   - **Solution:** Enable `pg_trgm`, add GIN trigram index on searchable `customers` text columns + composite `(locality_id, user_name) WHERE is_archived = false`, route exact/VC searches via `customer_vc_numbers` / trigram index, and rewrite `paymentStatus` filter with SQL `HAVING` pagination.
   - **Benefit:** Converts `Seq Scan` into bitmap/index lookups and enables true database-level pagination for all filter combinations.
   - **Files Affected:** New Prisma migration SQL + `src/modules/customers/customers.service.ts`.
   - **Migration Required:** Yes (SQL migration adding `pg_trgm` extension + indexes). **Existing Data Impact:** None (non-destructive index creation; run `CREATE INDEX CONCURRENTLY` if live traffic exists).

4. **Add Neon Connection Pooling (`DIRECT_URL` + Pool Limits + Query Timeouts)**
   - **Existing:** `prisma.ts` has no pool bounds; `schema.prisma` lacks `directUrl`; Postgres has `statement_timeout = 0`.
   - **Problem:** Cloud Run autoscaling can exhaust Neon connection slots; Prisma Migrate fails on PgBouncer transaction poolers without `directUrl`.
   - **Solution:** Configure Neon `-pooler` URL with `?pgbouncer=true&connection_limit=5&pool_timeout=15`, add `directUrl = env("DIRECT_URL")` in `schema.prisma`, and apply `statement_timeout = 15s` & `idle_in_transaction_session_timeout = 10s`.
   - **Benefit:** Stable Cloud Run <-> Neon connectivity under worker bursts and clean migrations.
   - **Files Affected:** `prisma/schema.prisma`, `.env` / deployment secrets, DB role/Neon config.
   - **Migration Required:** No DB schema table change. **Existing Data Impact:** None.

---

### P1 — Before Growth (100k+ Customers / 500k+ Payments)

1. **Add Partial Covering Indexes on `payments`** (`WHERE is_reversed = false` + `INCLUDE (amount, ...)` replacing the 4 existing non-partial date indexes). Eliminates `1,700+` heap buffer reads per summary query and speeds `listPayments` / `listWorkers` / customer snapshots.
   - **Files:** New SQL migration. **Migration Required:** Yes. **Data Impact:** None.
2. **Switch Customer List in Mobile & Backend to Keyset (Cursor) Pagination + Drop Unnecessary `COUNT(*)` per Page** (`limit + 1` fetch for `hasNextPage`). Eliminates deep `OFFSET` sorts as localities grow past 5k–50k customers.
   - **Files:** `customers.service.ts`, `customers.controller.ts`, frontend `CustomerListScreen.tsx`. **Migration:** No. **Data Impact:** None.
3. **Reduce Per-Request Query Round Trips on `POST /payments` & Auth Middleware (`16` -> `6–7` queries):**
   - Cache active user + `accessibleLocalityIds` briefly (e.g., `30–60s` in-process TTL or embed/validate cleanly) OR combine `users` + `admin_localities` into 1 query inside `authenticate`, and remove unused nested `include`s in `recordPayment`. Over Cloud Run <-> Neon (`10 ms` RTT), cuts ~`100 ms` pure network round-trip latency from every mobile API call.
   - **Files:** `src/middleware/auth.ts`, `src/modules/payments/payments.service.ts`. **Migration:** No. **Data Impact:** None.
4. **Enforce Import History Retention / Cleanup & Audit-Row Pruning for Cancelled `PREVIEW` Batches:**
   - Avoid retaining rejected/abandoned `PREVIEW` `customer_import_rows` indefinitely (auto-purge `PREVIEW` rows older than `7` days).
   - **Files:** `imports.service.ts` / scheduled cleanup job. **Migration:** Optional index on `(status, created_at)`. **Data Impact:** Cleans obsolete abandoned previews only.

---

### P2 — Future Scalability (500k–1M Customers / 5M–10M Payments)

1. **Snapshot `locality_id` on `payments` + Partition `payments` by `payment_date` (`RANGE` Monthly/Quarterly)** once `payments` exceeds **3M–5M rows**: Keeps active-month data & indexes under `~100 MB` in Neon RAM, eliminates `payments -> customers` join for locality totals, and isolates index maintenance.
   - **Files:** `prisma/schema.prisma`, custom SQL migration, `payments.service.ts`, `reports.service.ts`. **Migration:** Yes (table migration/backfill). **Data Impact:** Preserves all existing payment rows cleanly via backfill.
2. **Pre-Aggregated Monthly Summary Tables / Materialized Views** for closed months + **Async Worker Queue (Cloud Tasks)** for `30k–100k+` row Excel uploads & multi-thousand-row Excel exports.
   - **Files:** Background worker service + `imports.service.ts` / `reports.service.ts`. **Migration:** Optional summary tables. **Data Impact:** Additive only.
3. **Partition or Archive `audit_logs`** by `created_at` (quarterly/yearly) once exceeding `5M–10M` rows so historical compliance logs never slow operational inserts.

---

## 13. Future Scaling Strategy Summary

1. **Stage 1 — Current Pilot (30k Customers, 20 Workers, <200k Payments):** Implement **P0** items (`imports` bulk rewrite, SQL aggregations for dashboard/reports, `pg_trgm` search + partial customer index, Neon pooling). Keeps single `1 vCPU / 512 MiB` Cloud Run container + small Neon compute running smoothly with `< 50 ms` API latency and `0` timeouts.
2. **Stage 2 — Multi-Region Growth (100k–250k Customers, 1M+ Payments):** Apply **P1** items (`payments` partial covering indexes, cursor pagination on `CustomerList`, combined auth/locality lookup). Upgrade Neon compute RAM (`2–4 GB`) so hot B-trees stay cached (`>99%` buffer hit ratio).
3. **Stage 3 — Enterprise Scale (500k–1M Customers, 5M–10M+ Payments):** Apply **P2** items (range partitioning on `payments` & `audit_logs`, closed-month summary tables, async Cloud Tasks Excel jobs, Cloud Run horizontal scaling up to `10–15` instances behind Neon PgBouncer).

---

*Audit completed strictly read-only against `cable_tv_db`; isolated synthetic benchmark database `cable_tv_bench_audit` was dropped upon completion.*
