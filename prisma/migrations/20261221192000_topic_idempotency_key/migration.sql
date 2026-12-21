ALTER TABLE "Topic" ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "Topic_idempotencyKey_key" ON "Topic"("idempotencyKey");
