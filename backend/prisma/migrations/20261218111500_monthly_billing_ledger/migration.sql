-- Monthly billing ledger (10th-of-month cycle starting 2026-12) and customer freeze/disconnect metadata

CREATE TYPE "MonthlyBillStatus" AS ENUM ('UNPAID', 'PARTIAL', 'PAID', 'FROZEN', 'WAIVED');

ALTER TABLE "customers"
ADD COLUMN "billing_start_month" VARCHAR(7) NOT NULL DEFAULT '2026-12',
ADD COLUMN "frozen_at" TIMESTAMP(3),
ADD COLUMN "freeze_reason" VARCHAR(500),
ADD COLUMN "disconnected_at" TIMESTAMP(3),
ADD COLUMN "disconnect_reason" VARCHAR(500);

CREATE TABLE "customer_monthly_bills" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_id" UUID NOT NULL,
    "billing_month" VARCHAR(7) NOT NULL,
    "cycle_start_date" TIMESTAMP(3) NOT NULL,
    "due_end_date" TIMESTAMP(3) NOT NULL,
    "billed_amount" DECIMAL(12,2) NOT NULL,
    "paid_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" "MonthlyBillStatus" NOT NULL DEFAULT 'UNPAID',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_monthly_bills_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "payment_id" UUID NOT NULL,
    "bill_id" UUID NOT NULL,
    "allocated_amount" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "customer_monthly_bills_customer_id_billing_month_key" ON "customer_monthly_bills"("customer_id", "billing_month");
CREATE INDEX "customer_monthly_bills_customer_id_status_billing_month_idx" ON "customer_monthly_bills"("customer_id", "status", "billing_month");
CREATE INDEX "customer_monthly_bills_billing_month_status_idx" ON "customer_monthly_bills"("billing_month", "status");

CREATE UNIQUE INDEX "payment_allocations_payment_id_bill_id_key" ON "payment_allocations"("payment_id", "bill_id");
CREATE INDEX "payment_allocations_bill_id_idx" ON "payment_allocations"("bill_id");

ALTER TABLE "customer_monthly_bills"
ADD CONSTRAINT "customer_monthly_bills_customer_id_fkey"
FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payment_allocations"
ADD CONSTRAINT "payment_allocations_payment_id_fkey"
FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payment_allocations"
ADD CONSTRAINT "payment_allocations_bill_id_fkey"
FOREIGN KEY ("bill_id") REFERENCES "customer_monthly_bills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill December 2026 bills for existing active customers (10 Dec 2026 - 20 Dec 2026 IST)
WITH dec_paid AS (
  SELECT
    p.customer_id,
    COALESCE(SUM(p.amount), 0)::DECIMAL(12, 2) AS paid_total
  FROM "payments" p
  WHERE p.is_reversed = false
    AND p.payment_date >= TIMESTAMP '2026-11-30 18:30:00'
    AND p.payment_date <= TIMESTAMP '2026-12-31 18:29:59.999'
  GROUP BY p.customer_id
)
INSERT INTO "customer_monthly_bills" (
  "id",
  "customer_id",
  "billing_month",
  "cycle_start_date",
  "due_end_date",
  "billed_amount",
  "paid_amount",
  "status",
  "created_at",
  "updated_at"
)
SELECT
  gen_random_uuid(),
  c.id,
  '2026-12',
  TIMESTAMP '2026-12-09 18:30:00',
  TIMESTAMP '2026-12-20 18:29:59.999',
  c.price,
  LEAST(c.price, COALESCE(dp.paid_total, 0)),
  CASE
    WHEN c.price = 0 OR COALESCE(dp.paid_total, 0) >= c.price THEN 'PAID'::"MonthlyBillStatus"
    WHEN COALESCE(dp.paid_total, 0) > 0 THEN 'PARTIAL'::"MonthlyBillStatus"
    ELSE 'UNPAID'::"MonthlyBillStatus"
  END,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "customers" c
LEFT JOIN dec_paid dp ON dp.customer_id = c.id
WHERE c.is_archived = false
  AND c.status = 'ACTIVE'
ON CONFLICT ("customer_id", "billing_month") DO NOTHING;

-- Allocate existing December 2026 non-reversed payments chronologically onto 2026-12 bills
WITH ordered_dec_payments AS (
  SELECT
    p.id AS payment_id,
    b.id AS bill_id,
    p.amount,
    b.billed_amount,
    COALESCE(
      SUM(p.amount) OVER (
        PARTITION BY p.customer_id
        ORDER BY p.payment_date ASC, p.created_at ASC, p.id ASC
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ),
      0
    ) AS prev_paid
  FROM "payments" p
  INNER JOIN "customer_monthly_bills" b
    ON b.customer_id = p.customer_id AND b.billing_month = '2026-12'
  WHERE p.is_reversed = false
    AND p.payment_date >= TIMESTAMP '2026-11-30 18:30:00'
    AND p.payment_date <= TIMESTAMP '2026-12-31 18:29:59.999'
)
INSERT INTO "payment_allocations" ("id", "payment_id", "bill_id", "allocated_amount", "created_at")
SELECT
  gen_random_uuid(),
  payment_id,
  bill_id,
  LEAST(amount, GREATEST(0, billed_amount - prev_paid)),
  CURRENT_TIMESTAMP
FROM ordered_dec_payments
WHERE LEAST(amount, GREATEST(0, billed_amount - prev_paid)) > 0
ON CONFLICT ("payment_id", "bill_id") DO NOTHING;
