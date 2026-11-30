-- Phase 2: Access Control & Entitlements foundation

ALTER TYPE "EnrollmentStatus" ADD VALUE IF NOT EXISTS 'SUSPENDED';

CREATE TYPE "CohortCompletionPolicy" AS ENUM ('READ_ONLY', 'ACTIVE', 'CLOSED');
ALTER TABLE "Cohort" ADD COLUMN IF NOT EXISTS "completionPolicy" "CohortCompletionPolicy" NOT NULL DEFAULT 'READ_ONLY';

CREATE TYPE "LearningAttemptStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'ABANDONED');

CREATE TABLE IF NOT EXISTS "LearningAttempt" (
    "id" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "cohortId" TEXT,
    "status" "LearningAttemptStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "isLegacy" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LearningAttempt_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "LearningAttempt_enrollmentId_status_idx" ON "LearningAttempt"("enrollmentId", "status");
CREATE INDEX IF NOT EXISTS "LearningAttempt_cohortId_idx" ON "LearningAttempt"("cohortId");
ALTER TABLE "LearningAttempt" ADD CONSTRAINT "LearningAttempt_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LearningAttempt" ADD CONSTRAINT "LearningAttempt_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "Cohort"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Progress" ADD COLUMN IF NOT EXISTS "attemptId" TEXT;
CREATE INDEX IF NOT EXISTS "Progress_attemptId_idx" ON "Progress"("attemptId");
ALTER TABLE "Progress" ADD CONSTRAINT "Progress_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "LearningAttempt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "SuspensionRecordStatus" AS ENUM ('OPEN', 'RESTORED', 'SUPERSEDED');

CREATE TABLE IF NOT EXISTS "EnrollmentSuspension" (
    "id" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "previousStatus" "EnrollmentStatus" NOT NULL,
    "previousExpiresAt" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "suspendedById" TEXT NOT NULL,
    "suspendedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restoredAt" TIMESTAMP(3),
    "restoredById" TEXT,
    "compensatoryDays" INTEGER,
    "restoreReason" TEXT,
    "status" "SuspensionRecordStatus" NOT NULL DEFAULT 'OPEN',
    CONSTRAINT "EnrollmentSuspension_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "EnrollmentSuspension_enrollmentId_status_idx" ON "EnrollmentSuspension"("enrollmentId", "status");
CREATE INDEX IF NOT EXISTS "EnrollmentSuspension_suspendedAt_idx" ON "EnrollmentSuspension"("suspendedAt");
ALTER TABLE "EnrollmentSuspension" ADD CONSTRAINT "EnrollmentSuspension_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EnrollmentSuspension" ADD CONSTRAINT "EnrollmentSuspension_suspendedById_fkey" FOREIGN KEY ("suspendedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EnrollmentSuspension" ADD CONSTRAINT "EnrollmentSuspension_restoredById_fkey" FOREIGN KEY ("restoredById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "AccessResourceType" AS ENUM ('COURSE', 'TOPIC', 'COHORT', 'LIVE_SESSION');

CREATE TABLE IF NOT EXISTS "AccessOverride" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "resourceType" "AccessResourceType" NOT NULL,
    "resourceId" TEXT NOT NULL,
    "allowedAction" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "revokeReason" TEXT,
    CONSTRAINT "AccessOverride_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AccessOverride_userId_resourceType_resourceId_expiresAt_idx" ON "AccessOverride"("userId", "resourceType", "resourceId", "expiresAt");
CREATE INDEX IF NOT EXISTS "AccessOverride_expiresAt_idx" ON "AccessOverride"("expiresAt");
ALTER TABLE "AccessOverride" ADD CONSTRAINT "AccessOverride_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AccessOverride" ADD CONSTRAINT "AccessOverride_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AccessOverride" ADD CONSTRAINT "AccessOverride_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Certificate" ADD COLUMN IF NOT EXISTS "attemptId" TEXT;
ALTER TABLE "Certificate" ADD COLUMN IF NOT EXISTS "revokedAt" TIMESTAMP(3);
ALTER TABLE "Certificate" ADD COLUMN IF NOT EXISTS "revocationReason" TEXT;
ALTER TABLE "Certificate" ADD COLUMN IF NOT EXISTS "revokedById" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Certificate_attemptId_key" ON "Certificate"("attemptId");
CREATE INDEX IF NOT EXISTS "Certificate_revokedAt_idx" ON "Certificate"("revokedAt");
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "LearningAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'support';
