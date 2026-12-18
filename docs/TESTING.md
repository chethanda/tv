# Testing Documentation

## 1. Backend Integration Tests (PostgreSQL + Supertest + Vitest)

Run the full integration test suite against PostgreSQL:
```bash
cd backend
npm test
```

### Covered Test Matrix (`backend/tests/api.integration.test.ts`)
1. **Multi-Role Authentication & Token Refresh**:
   - Phone number + password login for `SUPER_ADMIN`, `ADMIN`, `WORKER`.
   - Refresh token rotation via `/api/auth/refresh`.
2. **RBAC & Locality Authorization**:
   - Workers blocked (`403`) from admin routes, worker creation, and customer master edits.
   - Admin 1 blocked (`403`) from viewing or editing customers in Admin 2's locality (`VIJAYANAGAR`).
3. **Locality Exclusivity & Normalization**:
   - Prevents assigning the same locality to two admins unless `allowSharedLocalities: true`.
   - Prevents duplicate locality names across whitespace/casing differences (`"  arch_road "` vs `"ARCH_ROAD"`).
4. **Global VC Uniqueness**:
   - Allows identical `VC_NUMBER_1` and `VC_NUMBER_2` within the same customer (`customer_vc_numbers` inserts once).
   - Rejects (`409`) assigning an existing VC number to another customer via `VC_NUMBER_1` or `VC_NUMBER_2`.
   - Allows duplicate `PH_NUMBER`, `NETWORK_ID`, and `USER_NAME`.
5. **Customer Editing & Audit Trail**:
   - Enforces VC uniqueness on edit; records field-level `oldValues`, `newValues`, `actorId`, and timestamp in `audit_logs`.
6. **Excel Mode A (Append)**:
   - Maps columns dynamically by header name regardless of order.
   - Rejects invalid rows (missing `USER_NAME`, negative `PRICE`, empty `LOCALITY`, intra-file VC duplicates, DB VC conflicts), blocks confirmation (`409`), and generates downloadable `.xlsx` error report.
   - Auto-creates new localities on confirm.
7. **Excel Mode B (Replace)**:
   - Matches existing customers by VC number and `(USER_NAME + PH_NUMBER + LOCALITY)` fallback for empty-VC rows.
   - Soft-archives removed customers while preserving all historical payments and audit logs.
8. **Payment Calculations, Concurrency & Reversal**:
   - Concurrent duplicate submissions with same `idempotencyKey` allow exactly 1 insert (`201`) and reject the race (`409`).
   - Reversals blocked (`403`) for Workers and Admins; allowed (`200`) for Super Admin with mandatory reason.
9. **Dashboards, Reports, Exports & Audit Logs**:
   - Verifies Super Admin, Admin, and Worker dashboard payloads, `.xlsx` and `.csv` report downloads, and system audit logs.

## 2. Frontend TypeScript & Unit Tests

```bash
cd frontend
npm run typecheck
npm test
```
