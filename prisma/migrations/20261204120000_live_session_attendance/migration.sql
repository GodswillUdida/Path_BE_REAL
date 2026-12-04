-- Live Session Attendance (additive). Do not edit after apply.

-- Delivery mode on existing sessions
CREATE TYPE "LiveSessionDeliveryMode" AS ENUM ('ONLINE', 'PHYSICAL', 'HYBRID');
CREATE TYPE "AttendanceOutcome" AS ENUM ('PRESENT', 'LATE', 'LEFT_EARLY', 'ABSENT', 'EXCUSED', 'UNVERIFIED');
CREATE TYPE "AttendanceRecordState" AS ENUM ('PROVISIONAL', 'FINALIZED', 'REOPENED');
CREATE TYPE "AttendanceEventType" AS ENUM ('CHECK_IN', 'CHECK_OUT', 'PROVIDER_JOIN', 'PROVIDER_LEAVE', 'MANUAL_PRESENT', 'MANUAL_ABSENT', 'AUTOMATED_RECONCILIATION', 'ADMIN_CORRECTION');
CREATE TYPE "AttendanceEvidenceSource" AS ENUM ('QR', 'MANUAL_SHEET', 'PROVIDER', 'SYSTEM', 'ADMIN');
CREATE TYPE "AttendanceRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

ALTER TABLE "LiveSession"
  ADD COLUMN IF NOT EXISTS "deliveryMode" "LiveSessionDeliveryMode" NOT NULL DEFAULT 'ONLINE',
  ADD COLUMN IF NOT EXISTS "attendanceEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "qrAttendanceEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "LiveSessionAttendance" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "cohortId" TEXT,
  "outcome" "AttendanceOutcome" NOT NULL DEFAULT 'UNVERIFIED',
  "state" "AttendanceRecordState" NOT NULL DEFAULT 'PROVISIONAL',
  "attendedSeconds" INTEGER NOT NULL DEFAULT 0,
  "requiredSeconds" INTEGER,
  "firstCheckInAt" TIMESTAMP(3),
  "lastCheckOutAt" TIMESTAMP(3),
  "lateBySeconds" INTEGER,
  "leftEarlySeconds" INTEGER,
  "evidenceSource" "AttendanceEvidenceSource",
  "calculationMeta" JSONB,
  "finalizedAt" TIMESTAMP(3),
  "finalizedById" TEXT,
  "overrideReason" TEXT,
  "overrideById" TEXT,
  "overrideAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LiveSessionAttendance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LiveSessionAttendance_sessionId_userId_key" ON "LiveSessionAttendance"("sessionId", "userId");
CREATE INDEX "LiveSessionAttendance_userId_outcome_idx" ON "LiveSessionAttendance"("userId", "outcome");
CREATE INDEX "LiveSessionAttendance_sessionId_state_idx" ON "LiveSessionAttendance"("sessionId", "state");
CREATE INDEX "LiveSessionAttendance_cohortId_outcome_idx" ON "LiveSessionAttendance"("cohortId", "outcome");

ALTER TABLE "LiveSessionAttendance" ADD CONSTRAINT "LiveSessionAttendance_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "LiveSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LiveSessionAttendance" ADD CONSTRAINT "LiveSessionAttendance_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "LiveSessionAttendanceEvent" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "attendanceId" TEXT,
  "userId" TEXT NOT NULL,
  "type" "AttendanceEventType" NOT NULL,
  "source" "AttendanceEvidenceSource" NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "externalEventId" TEXT,
  "meta" JSONB,
  "recordedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LiveSessionAttendanceEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LiveSessionAttendanceEvent_sessionId_externalEventId_key"
  ON "LiveSessionAttendanceEvent"("sessionId", "externalEventId");
CREATE INDEX "LiveSessionAttendanceEvent_sessionId_userId_occurredAt_idx"
  ON "LiveSessionAttendanceEvent"("sessionId", "userId", "occurredAt");
CREATE INDEX "LiveSessionAttendanceEvent_attendanceId_occurredAt_idx"
  ON "LiveSessionAttendanceEvent"("attendanceId", "occurredAt");

ALTER TABLE "LiveSessionAttendanceEvent" ADD CONSTRAINT "LiveSessionAttendanceEvent_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "LiveSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LiveSessionAttendanceEvent" ADD CONSTRAINT "LiveSessionAttendanceEvent_attendanceId_fkey"
  FOREIGN KEY ("attendanceId") REFERENCES "LiveSessionAttendance"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LiveSessionAttendanceEvent" ADD CONSTRAINT "LiveSessionAttendanceEvent_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "LiveSessionAttendanceToken" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "purpose" TEXT NOT NULL DEFAULT 'CHECK_IN',
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "usedCount" INTEGER NOT NULL DEFAULT 0,
  "maxUses" INTEGER,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LiveSessionAttendanceToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LiveSessionAttendanceToken_tokenHash_key" ON "LiveSessionAttendanceToken"("tokenHash");
CREATE INDEX "LiveSessionAttendanceToken_sessionId_purpose_expiresAt_idx"
  ON "LiveSessionAttendanceToken"("sessionId", "purpose", "expiresAt");
ALTER TABLE "LiveSessionAttendanceToken" ADD CONSTRAINT "LiveSessionAttendanceToken_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "LiveSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AttendanceExcuseRequest" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "attendanceId" TEXT,
  "timing" TEXT NOT NULL DEFAULT 'RETRO',
  "reasonCategory" TEXT NOT NULL,
  "explanation" TEXT,
  "evidenceUrl" TEXT,
  "status" "AttendanceRequestStatus" NOT NULL DEFAULT 'PENDING',
  "reviewedById" TEXT,
  "reviewReason" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AttendanceExcuseRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AttendanceExcuseRequest_sessionId_status_idx" ON "AttendanceExcuseRequest"("sessionId", "status");
CREATE INDEX "AttendanceExcuseRequest_userId_status_idx" ON "AttendanceExcuseRequest"("userId", "status");
ALTER TABLE "AttendanceExcuseRequest" ADD CONSTRAINT "AttendanceExcuseRequest_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "LiveSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AttendanceExcuseRequest" ADD CONSTRAINT "AttendanceExcuseRequest_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AttendanceExcuseRequest" ADD CONSTRAINT "AttendanceExcuseRequest_attendanceId_fkey"
  FOREIGN KEY ("attendanceId") REFERENCES "LiveSessionAttendance"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AttendanceExcuseRequest" ADD CONSTRAINT "AttendanceExcuseRequest_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "AttendanceCorrectionRequest" (
  "id" TEXT NOT NULL,
  "attendanceId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "explanation" TEXT NOT NULL,
  "evidenceUrl" TEXT,
  "status" "AttendanceRequestStatus" NOT NULL DEFAULT 'PENDING',
  "reviewedById" TEXT,
  "reviewReason" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "previousOutcome" "AttendanceOutcome",
  "newOutcome" "AttendanceOutcome",
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AttendanceCorrectionRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AttendanceCorrectionRequest_attendanceId_status_idx" ON "AttendanceCorrectionRequest"("attendanceId", "status");
CREATE INDEX "AttendanceCorrectionRequest_userId_status_idx" ON "AttendanceCorrectionRequest"("userId", "status");
ALTER TABLE "AttendanceCorrectionRequest" ADD CONSTRAINT "AttendanceCorrectionRequest_attendanceId_fkey"
  FOREIGN KEY ("attendanceId") REFERENCES "LiveSessionAttendance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AttendanceCorrectionRequest" ADD CONSTRAINT "AttendanceCorrectionRequest_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AttendanceCorrectionRequest" ADD CONSTRAINT "AttendanceCorrectionRequest_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "AttendanceAuditLog" (
  "id" TEXT NOT NULL,
  "attendanceId" TEXT,
  "sessionId" TEXT,
  "userId" TEXT,
  "actorId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "reason" TEXT,
  "before" JSONB,
  "after" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AttendanceAuditLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AttendanceAuditLog_attendanceId_createdAt_idx" ON "AttendanceAuditLog"("attendanceId", "createdAt");
CREATE INDEX "AttendanceAuditLog_sessionId_createdAt_idx" ON "AttendanceAuditLog"("sessionId", "createdAt");
CREATE INDEX "AttendanceAuditLog_actorId_createdAt_idx" ON "AttendanceAuditLog"("actorId", "createdAt");
ALTER TABLE "AttendanceAuditLog" ADD CONSTRAINT "AttendanceAuditLog_attendanceId_fkey"
  FOREIGN KEY ("attendanceId") REFERENCES "LiveSessionAttendance"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AttendanceAuditLog" ADD CONSTRAINT "AttendanceAuditLog_actorId_fkey"
  FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
