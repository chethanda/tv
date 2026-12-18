-- Add optional UPI ID and UPI scanner QR image path for admins
ALTER TABLE "users"
ADD COLUMN "upi_id" VARCHAR(150),
ADD COLUMN "upi_qr_path" VARCHAR(500);
