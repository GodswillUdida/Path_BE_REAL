/*
  Warnings:

  - A unique constraint covering the columns `[attemptId,topicId]` on the table `Progress` will be added. If there are existing duplicate values, this will fail.

*/
-- DropIndex
DROP INDEX "Certificate_enrollmentId_key";

-- DropIndex
DROP INDEX "Progress_enrollmentId_topicId_key";

-- AlterTable
ALTER TABLE "LearningAttempt" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- CreateIndex
CREATE INDEX "Certificate_enrollmentId_idx" ON "Certificate"("enrollmentId");

-- CreateIndex
CREATE INDEX "Order_userId_idempotencyKey_idx" ON "Order"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "Progress_enrollmentId_idx" ON "Progress"("enrollmentId");

-- CreateIndex
CREATE UNIQUE INDEX "Progress_attemptId_topicId_key" ON "Progress"("attemptId", "topicId");

-- Allow at most one legacy certificate without a learning attempt
CREATE UNIQUE INDEX "certificate_one_legacy_per_enrollment"
ON "Certificate"("enrollmentId")
WHERE "attemptId" IS NULL;


