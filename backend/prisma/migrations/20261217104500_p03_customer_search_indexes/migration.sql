-- P0-3: Customer Search, Locality Browsing, and Filter Index Optimizations (Additive, Non-Destructive)

-- Enable PostgreSQL trigram extension for partial ILIKE '%term%' searches
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Partial GIN trigram indexes on searchable text fields for active (non-archived) customers
CREATE INDEX IF NOT EXISTS "customers_user_name_trgm_idx"
  ON "customers" USING gin ("user_name" gin_trgm_ops)
  WHERE "is_archived" = false;

CREATE INDEX IF NOT EXISTS "customers_ph_number_trgm_idx"
  ON "customers" USING gin ("ph_number" gin_trgm_ops)
  WHERE "is_archived" = false;

CREATE INDEX IF NOT EXISTS "customers_network_id_trgm_idx"
  ON "customers" USING gin ("network_id" gin_trgm_ops)
  WHERE "is_archived" = false AND "network_id" IS NOT NULL;

-- Single trigram index on customer_vc_numbers covering partial searches across both VC_NUMBER_1 & VC_NUMBER_2
CREATE INDEX IF NOT EXISTS "customer_vc_numbers_vc_number_trgm_idx"
  ON "customer_vc_numbers" USING gin ("vc_number" gin_trgm_ops);

-- Pre-sorted partial composite index for locality customer listing & deterministic pagination
CREATE INDEX IF NOT EXISTS "customers_active_locality_name_idx"
  ON "customers" ("locality_id", "user_name", "id")
  WHERE "is_archived" = false;

-- Functional partial index matching case-insensitive packName filtering within locality
CREATE INDEX IF NOT EXISTS "customers_active_loc_lower_pack_idx"
  ON "customers" ("locality_id", LOWER("pack_name"), "status")
  WHERE "is_archived" = false AND "pack_name" IS NOT NULL;
