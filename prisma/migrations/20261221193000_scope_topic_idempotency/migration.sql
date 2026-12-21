-- Replace the global topic idempotency key with actor + module scoped uniqueness.
-- Existing rows keep their historical key but are intentionally not replayed:
-- they have no trustworthy actor or request fingerprint.
ALTER TABLE "Topic"
  ADD COLUMN "idempotencyActorId" TEXT,
  ADD COLUMN "idempotencyFingerprint" TEXT;

DROP INDEX IF EXISTS "Topic_idempotencyKey_key";

CREATE UNIQUE INDEX "Topic_moduleId_idempotencyActorId_idempotencyKey_key"
  ON "Topic"("moduleId", "idempotencyActorId", "idempotencyKey");
