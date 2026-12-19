-- CreateTable
CREATE TABLE "worker_localities" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "worker_id" UUID NOT NULL,
    "locality_id" UUID NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "worker_localities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "worker_localities_worker_id_locality_id_key" ON "worker_localities"("worker_id", "locality_id");

-- CreateIndex
CREATE INDEX "worker_localities_locality_id_idx" ON "worker_localities"("locality_id");

-- AddForeignKey
ALTER TABLE "worker_localities" ADD CONSTRAINT "worker_localities_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worker_localities" ADD CONSTRAINT "worker_localities_locality_id_fkey" FOREIGN KEY ("locality_id") REFERENCES "localities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve existing workers' current parent-admin locality access at migration time
INSERT INTO "worker_localities" ("id", "worker_id", "locality_id")
SELECT gen_random_uuid(), w."id", al."locality_id"
FROM "users" w
INNER JOIN "admin_localities" al ON al."admin_id" = w."parent_admin_id"
WHERE w."role" = 'WORKER'
  AND w."deleted_at" IS NULL
ON CONFLICT ("worker_id", "locality_id") DO NOTHING;
