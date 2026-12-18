# Cable TV Customer Management & Payment Collection System — Architecture & Design

## 1. System Overview

A production-ready, multi-role Cable TV Customer Management and Payment Collection platform built with:
- **Frontend**: React Native CLI (TypeScript, strictly non-Expo, Android-first) + React Navigation + Redux Toolkit + React Hook Form + Axios + Keychain Secure Token Storage.
- **Backend**: Node.js + Express.js + TypeScript (Modular MVC architecture), Zod validation, JWT (Access + Refresh tokens), Argon2 password hashing, Multer + ExcelJS, Day.js, Helmet, Rate Limiting.
- **Database**: PostgreSQL + Prisma ORM with normalized tables, strict unique constraints, foreign keys, indexes, and ACID transactions.

---

## 2. Confirmed Business Decisions

1. **Billing & Outstanding Calculation**:
   - **Current-Month / Date-Range Snapshot (without carry-forward arrears)**.
   - For a selected period (`startDate` to `endDate`, defaulting to the current calendar month in company timezone / UTC):
     - `expected_amount` for an `ACTIVE` customer = `customer.price` (`0` for `INACTIVE`/`DISCONNECTED` unless payments exist in that range).
     - `collected_amount` = `SUM(payments.amount)` where `payments.is_reversed = false` and `payments.payment_date` falls within `[startDate, endDate]`.
     - `outstanding_amount` = `MAX(0, expected_amount - collected_amount)`.
     - Customer payment status for the period:
       - `PAID`: `collected_amount >= expected_amount` (for active customers with `expected_amount > 0`, or `price == 0` active)
       - `PARTIAL`: `0 < collected_amount < expected_amount`
       - `UNPAID`: `collected_amount == 0 && expected_amount > 0`
2. **Excel Mode B (Replace) Customer Matching**:
   - Primary match: Optional `CUSTOMER_ID` (if exported from the system), then stable VC identity across `VC_NUMBER_1` or `VC_NUMBER_2` within the selected import scope.
   - Fallback match for rows where both VC fields are empty: normalized `(USER_NAME + PH_NUMBER + LOCALITY)` within the selected import scope. If multiple ambiguous matches exist, the row is flagged as a validation conflict and blocks import.
   - Cross-scope VC conflicts (VC already assigned to a customer outside the selected replacement scope) block replacement with explicit error reporting.
   - Replacement never deletes `payments` or `audit_logs`, and soft-archives removed customers (`is_archived = true`, `archived_at = NOW()`, `status = DISCONNECTED` or archived flag preserved) while storing full snapshot rows in `customer_import_batches` and `customer_import_rows`.
3. **Payment Reversals**:
   - **Super Admin only**, with a mandatory `reason`.
   - Historical payments are immutable (`payments` rows are never updated/deleted; reversal inserts a `payment_reversals` record and sets `is_reversed = true` inside an ACID transaction with an `audit_logs` entry).
4. **Authentication & Mobile Target**:
   - **Email + Password** login across all three roles (`SUPER_ADMIN`, `ADMIN`, `WORKER`).
   - **Android-first** React Native CLI build.

---

## 3. Role Hierarchy & Authorization Matrix

```
SUPER_ADMIN (System-wide access)
 ├── ADMIN (Assigned Localities)
 │    ├── WORKER (Inherits parent Admin's assigned Localities)
 │    └── WORKER
 └── ADMIN
```

| Capability | SUPER_ADMIN | ADMIN | WORKER |
|---|---|---|---|
| Create / Edit / Toggle Admins | Yes | No | No |
| Create / Edit / Activate Localities | Yes | No | No |
| Assign Localities to Admins | Yes | No | No |
| Create / Edit / Toggle / Reset Password of Workers | Yes (any) | Yes (own workers) | No |
| Excel Import (Mode A Append / Mode B Replace) | Yes (any Admin) | Yes (own data only) | No |
| View Customers | All | Assigned localities | Parent admin's localities |
| Create Single Customer | Yes | Yes (assigned localities) | No |
| Edit Customer Master Details (with VC uniqueness + Audit) | Yes (all) | Yes (assigned localities) | No |
| Record Customer Payment (incl. partial) | Yes (optional/audit) | Yes (assigned localities) | Yes (parent admin localities) |
| Reverse Payment (with mandatory reason) | Yes | No | No |
| View Reports & Export Excel/CSV | All | Scoped to own localities/workers | Personal history & summary |
| View System Audit Logs | Yes (all) | Own locality customer history | No |

---

## 4. Database Entity-Relationship Diagram

```mermaid
erDiagram
    users ||--o{ users : "parent_admin_id (Admin -> Workers)"
    users ||--o{ admin_localities : "admin_id"
    areas ||--o{ localities : "area_id"
    localities ||--o{ admin_localities : "locality_id"
    localities ||--o{ customers : "locality_id"
    customers ||--o{ customer_vc_numbers : "customer_id"
    customers ||--o{ payments : "customer_id"
    users ||--o{ payments : "collector_id"
    users ||--o{ payments : "admin_id"
    payments ||--o| payment_reversals : "payment_id"
    users ||--o{ payment_reversals : "reversed_by_id"
    users ||--o{ customer_import_batches : "uploaded_by_id"
    localities ||--o{ customer_import_batches : "scope_locality_id"
    customer_import_batches ||--o{ customer_import_rows : "batch_id"
    customers ||--o{ customer_import_rows : "matched_customer_id"
    users ||--o{ audit_logs : "actor_id"

    users {
        uuid id PK
        string name
        string email UK
        string phone
        string password_hash
        enum role "SUPER_ADMIN | ADMIN | WORKER"
        boolean is_active
        uuid parent_admin_id FK
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    areas {
        uuid id PK
        string name UK
        string normalized_name UK
        boolean is_active
        timestamp created_at
        timestamp updated_at
    }

    localities {
        uuid id PK
        uuid area_id FK
        string name
        string normalized_name UK
        boolean is_active
        boolean allow_multi_admin
        timestamp created_at
        timestamp updated_at
    }

    admin_localities {
        uuid id PK
        uuid admin_id FK
        uuid locality_id FK
        timestamp assigned_at
    }

    customers {
        uuid id PK
        string sl_no
        string user_name
        string normalized_name
        string ph_number
        string vc_number_1
        string vc_number_2
        string network_id
        string pack_name
        uuid locality_id FK
        decimal price
        enum status "ACTIVE | INACTIVE | DISCONNECTED"
        boolean is_archived
        timestamp archived_at
        uuid last_import_batch_id FK
        timestamp created_at
        timestamp updated_at
    }

    customer_vc_numbers {
        uuid id PK
        uuid customer_id FK
        string vc_number UK
        timestamp created_at
    }

    payments {
        uuid id PK
        uuid customer_id FK
        decimal amount
        timestamp payment_date
        enum payment_mode "CASH | UPI | BANK_TRANSFER | OTHER"
        string reference_id
        uuid collector_id FK
        uuid admin_id FK
        string remarks
        string idempotency_key UK
        boolean is_reversed
        timestamp created_at
    }

    payment_reversals {
        uuid id PK
        uuid payment_id UK,FK
        uuid reversed_by_id FK
        string reason
        timestamp reversed_at
    }

    customer_import_batches {
        uuid id PK
        enum mode "APPEND | REPLACE"
        enum status "PREVIEW | COMPLETED | FAILED | CANCELLED"
        string file_name
        uuid uploaded_by_id FK
        uuid scope_locality_id FK
        int total_rows
        int valid_rows
        int invalid_rows
        int duplicate_rows
        int inserted_count
        int updated_count
        int archived_count
        jsonb summary_json
        timestamp created_at
        timestamp completed_at
    }

    customer_import_rows {
        uuid id PK
        uuid batch_id FK
        int excel_row_number
        enum action "INSERT | UPDATE | ARCHIVE | REJECTED"
        uuid matched_customer_id FK
        jsonb raw_data
        jsonb previous_data
        jsonb errors_json
        timestamp created_at
    }

    audit_logs {
        uuid id PK
        uuid actor_id FK
        string actor_role
        string entity_type
        string entity_id
        string action
        jsonb old_values
        jsonb new_values
        jsonb metadata
        timestamp created_at
    }
```

---

## 5. Critical Data Integrity Invariants

1. **Global VC Uniqueness (`customer_vc_numbers.vc_number` UNIQUE)**:
   - VC numbers are trimmed and normalized (`UPPER(TRIM(vc))`) when checking uniqueness, stored as strings.
   - If `VC_NUMBER_1 === VC_NUMBER_2` within the same customer, only **one** row is inserted into `customer_vc_numbers` for that customer.
   - If a VC number belongs to Customer A and Customer B tries to claim it (via `VC_NUMBER_1` or `VC_NUMBER_2`), PostgreSQL UNIQUE constraint + pre-transaction validation reject it with an explicit error identifying Customer A.
   - During customer update, inside a serializable/row-locked Prisma transaction:
     - Fetch `customer_vc_numbers` matching the new VC set where `customer_id != currentCustomerId`.
     - If any exist -> reject (`409 Conflict`).
     - Delete old `customer_vc_numbers` for `currentCustomerId` and insert the deduplicated new VC numbers.
2. **Locality Normalization**:
   - `normalized_name = rawName.trim().replace(/\s+/g, ' ').toUpperCase()`.
   - Wait: what about `ARCH_ROAD` vs `ARCH ROAD`? Preserve display name as given on first creation (trimmed), and normalize casing + extra whitespace (`trim().replace(/\s+/g, ' ').toUpperCase()`), so `"arch_road"` and `"ARCH_ROAD"` map to the same locality without altering display name `"ARCH_ROAD"`.
3. **Immutable Payment Ledger**:
   - `payments` rows are append-only. Duplicate submissions are blocked by a unique `idempotency_key` (client-supplied UUID or derived deterministic key for rapid accidental double-taps within a short window) plus server-side validation.
   - Reversals are stored in `payment_reversals` (1-to-1 with `payments`) and toggle `payments.is_reversed = true` only by `SUPER_ADMIN` with mandatory `reason`.
4. **Recoverable Excel Replace**:
   - Mode B stores every affected customer's `previous_data` JSON snapshot inside `customer_import_rows` before updating or soft-archiving (`is_archived = true`).
   - When a customer is archived on Replace, their `customer_vc_numbers` rows remain linked OR wait: what if an archived customer's VC number is reused in a future import, or stays archived? Let's be careful:
     - Rule: "Never permanently delete customer records as part of replacement. Use soft deletion or archival. Preserve customer payment history."
     - If a customer is soft-archived (`is_archived = true`), what if they are re-activated/matched in a later import? Because `customer_vc_numbers` keeps their VC number pointing to `customer_id`, matching by VC number during a subsequent Replace (or Append) will find that `customer_id`! If matched during Replace, it un-archives (`is_archived = false`) and updates them, preserving all historical payments! And if another *different* customer tries to use an archived customer's VC in Append mode, we should clearly report the conflict (or if Super Admin replaces scope, it matches and updates). That keeps global uniqueness 100% intact.

---

## 6. Modular Backend MVC Structure

```
backend/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts
├── src/
│   ├── app.ts                  # Express app, middleware, routes, error handler
│   ├── server.ts               # Server entry point
│   ├── config/                 # env, prisma client, logger
│   ├── middleware/             # auth, rbac, localityGuard, validate, upload, rateLimit, errorHandler
│   ├── modules/
│   │   ├── auth/               # controller, service, routes, schema
│   │   ├── admins/             # controller, service, routes, schema
│   │   ├── workers/            # controller, service, routes, schema
│   │   ├── localities/         # controller, service, routes, schema (incl. areas)
│   │   ├── customers/          # controller, service, routes, schema
│   │   ├── customer-imports/   # controller, service, parser, validator, routes, schema
│   │   ├── payments/           # controller, service, routes, schema
│   │   ├── dashboard/          # controller, service, routes, schema
│   │   ├── reports/            # controller, service, exporters, routes, schema
│   │   └── audit-logs/         # controller, service, routes, schema
│   └── utils/                  # normalization, pagination, apiResponse, errors, dayjs
└── tests/                      # Vitest/Jest + Supertest integration tests against PostgreSQL
```
