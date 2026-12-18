# REST API Specification

Base URL: `/api`  
Content-Type: `application/json` (except `multipart/form-data` for Excel upload and binary `.xlsx`/`.csv` downloads)

## Standard Response Envelope

### Success
```json
{
  "success": true,
  "message": "Optional human-readable message",
  "data": {},
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 100,
    "totalPages": 5
  }
}
```

### Error
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR | UNAUTHORIZED | FORBIDDEN | NOT_FOUND | CONFLICT | INTERNAL_ERROR",
    "message": "Clear error description",
    "details": []
  }
}
```

---

## 1. Authentication (`/api/auth`)

| Method | Endpoint | Access | Description |
|---|---|---|---|
| POST | `/api/auth/login` | Public | Phone number + password login -> `{ accessToken, refreshToken, user }` |
| POST | `/api/auth/refresh` | Public | Exchange valid refresh token for new access + refresh tokens |
| POST | `/api/auth/logout` | Authenticated | Invalidate refresh token |
| GET | `/api/auth/me` | Authenticated | Current user profile + assigned localities |
| PUT | `/api/auth/change-password` | Authenticated | Change own password |

---

## 2. Admins (`/api/admins`) — `SUPER_ADMIN` only

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/admins` | Paginated list of admins with assigned localities & worker/customer counts |
| GET | `/api/admins/:id` | Admin details + assigned localities + collection stats |
| POST | `/api/admins` | Create admin (`name, email, phone, password, localityIds[]`) |
| PUT | `/api/admins/:id` | Update admin info (`name, email, phone`) |
| PATCH | `/api/admins/:id/status` | Activate / deactivate admin (`isActive`) |
| PUT | `/api/admins/:id/localities` | Assign localities (`localityIds[]`, `allowSharedLocalities?: boolean`) |

---

## 3. Workers (`/api/workers`) — `SUPER_ADMIN`, `ADMIN`

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/workers` | List workers (Admin sees own workers; Super Admin sees all or filters by `adminId`) |
| GET | `/api/workers/:id` | Worker details + daily/monthly stats |
| POST | `/api/workers` | Create worker (`name, email, phone, password`, `adminId` required if Super Admin) |
| PUT | `/api/workers/:id` | Edit worker (`name, email, phone`) |
| PATCH | `/api/workers/:id/status` | Activate / deactivate worker |
| PATCH | `/api/workers/:id/reset-password` | Reset worker password (`newPassword`) |

---

## 4. Localities & Areas (`/api/localities`)

| Method | Endpoint | Access | Description |
|---|---|---|---|
| GET | `/api/localities` | Authenticated | List localities scoped by role, with active customer count & assigned admins |
| GET | `/api/localities/areas` | Authenticated | List areas |
| POST | `/api/localities/areas` | `SUPER_ADMIN` | Create area |
| POST | `/api/localities` | `SUPER_ADMIN` | Create locality (`name, areaId?, allowMultiAdmin?`) |
| PUT | `/api/localities/:id` | `SUPER_ADMIN` | Rename locality / update area / toggle `allowMultiAdmin` |
| PATCH | `/api/localities/:id/status` | `SUPER_ADMIN` | Activate / deactivate locality |

---

## 5. Customers (`/api/customers`)

| Method | Endpoint | Access | Description |
|---|---|---|---|
| GET | `/api/customers/grouped-by-locality` | All roles (scoped) | Locality cards with customer counts, active counts, payment summary |
| GET | `/api/customers` | All roles (scoped) | Search (`q`), filter (`localityId, packName, status, paymentStatus, startDate, endDate`), sort (`name, price, createdAt`), paginate |
| GET | `/api/customers/:id` | All roles (scoped) | Full customer details + period payment summary + recent payments |
| GET | `/api/customers/:id/audit-history` | `SUPER_ADMIN`, `ADMIN` (scoped) | Field-level audit history for customer |
| POST | `/api/customers` | `SUPER_ADMIN`, `ADMIN` (scoped) | Create single customer with VC uniqueness transaction |
| PUT | `/api/customers/:id` | `SUPER_ADMIN`, `ADMIN` (scoped) | Edit customer details (VC uniqueness + locality permission + field-level audit logs) |

---

## 6. Customer Excel Imports (`/api/customer-imports`) — `SUPER_ADMIN`, `ADMIN` (self-scoped)

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/customer-imports/template` | Download standard `.xlsx` import template |
| GET | `/api/customer-imports` | List import batches with summary stats |
| GET | `/api/customer-imports/:batchId` | Batch details + row breakdown + validation errors |
| GET | `/api/customer-imports/:batchId/error-report` | Download `.xlsx` error report for failed/conflicting rows |
| POST | `/api/customer-imports/preview` | Multipart upload (`file`, `mode: APPEND|REPLACE`, `scopeLocalityId?` / `scopeType: ALL|LOCALITY`) -> returns batchId, preview summary, new localities, diff (added/updated/removed), and structured errors |
| POST | `/api/customer-imports/:batchId/confirm` | Execute validated preview batch in a single ACID transaction (blocked if any errors/duplicate conflicts exist) |

---

## 7. Payments (`/api/payments`)

| Method | Endpoint | Access | Description |
|---|---|---|---|
| GET | `/api/payments` | All roles (scoped) | Paginated payment list (`startDate, endDate, localityId, collectorId, adminId, paymentMode, includeReversed`) |
| POST | `/api/payments` | `SUPER_ADMIN`, `ADMIN`, `WORKER` (scoped) | Record payment (`customerId, amount, paymentDate?, paymentMode, referenceId?, remarks?, idempotencyKey`) |
| POST | `/api/payments/:id/reverse` | `SUPER_ADMIN` only | Reverse payment with mandatory `reason` (immutable ledger preserved) |

---

## 8. Dashboards (`/api/dashboard`)

| Method | Endpoint | Access | Description |
|---|---|---|---|
| GET | `/api/dashboard` | All roles | Role-appropriate metrics for `startDate..endDate` (default current month) |

---

## 9. Reports & Exports (`/api/reports`)

| Method | Endpoint | Access | Description |
|---|---|---|---|
| GET | `/api/reports/summary` | All roles (scoped) | `reportType` = `daily | weekly | monthly | admin | worker | locality | outstanding | customer_history`, with `startDate, endDate, localityId, adminId, workerId, customerId` |
| GET | `/api/reports/export` | `SUPER_ADMIN`, `ADMIN` (scoped) | Same filters + `format=xlsx|csv` -> streams downloadable report |

---

## 10. Audit Logs (`/api/audit-logs`)

| Method | Endpoint | Access | Description |
|---|---|---|---|
| GET | `/api/audit-logs` | `SUPER_ADMIN` | Paginated system-wide audit logs (`entityType, action, actorId, startDate, endDate`) |
