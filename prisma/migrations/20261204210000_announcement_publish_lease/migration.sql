-- Announcement publication lease (additive).
ALTER TABLE "Announcement"
  ADD COLUMN IF NOT EXISTS "publishLeaseToken" TEXT,
  ADD COLUMN IF NOT EXISTS "publishLeaseExpiresAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "Announcement_status_publishLeaseExpiresAt_idx"
  ON "Announcement"("status", "publishLeaseExpiresAt");
