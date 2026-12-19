-- CreateEnum
CREATE TYPE "HandoverStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED');

-- CreateTable
CREATE TABLE "worker_handovers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "worker_id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "submitted_amount" DECIMAL(12,2) NOT NULL,
    "received_amount" DECIMAL(12,2),
    "payment_mode" "PaymentMode" NOT NULL DEFAULT 'CASH',
    "reference_id" VARCHAR(150),
    "worker_remarks" VARCHAR(500),
    "admin_remarks" VARCHAR(500),
    "status" "HandoverStatus" NOT NULL DEFAULT 'PENDING',
    "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_at" TIMESTAMP(3),
    "reviewed_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "worker_handovers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "worker_handovers_worker_id_status_submitted_at_idx" ON "worker_handovers"("worker_id", "status", "submitted_at");

-- CreateIndex
CREATE INDEX "worker_handovers_admin_id_status_submitted_at_idx" ON "worker_handovers"("admin_id", "status", "submitted_at");

-- CreateIndex
CREATE INDEX "worker_handovers_submitted_at_idx" ON "worker_handovers"("submitted_at");

-- AddForeignKey
ALTER TABLE "worker_handovers" ADD CONSTRAINT "worker_handovers_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worker_handovers" ADD CONSTRAINT "worker_handovers_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worker_handovers" ADD CONSTRAINT "worker_handovers_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
