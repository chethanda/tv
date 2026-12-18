-- AlterTable
ALTER TABLE "customers" ADD COLUMN "admin_id" UUID;

-- AlterTable
ALTER TABLE "customer_import_batches" ADD COLUMN "target_admin_id" UUID;

-- CreateIndex
CREATE INDEX "customers_admin_id_is_archived_status_idx" ON "customers"("admin_id", "is_archived", "status");

-- CreateIndex
CREATE INDEX "customer_import_batches_target_admin_id_created_at_idx" ON "customer_import_batches"("target_admin_id", "created_at");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_import_batches" ADD CONSTRAINT "customer_import_batches_target_admin_id_fkey" FOREIGN KEY ("target_admin_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
