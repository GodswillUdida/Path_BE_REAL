-- Partial unique index: one official (non-legacy) LearningAttempt per (enrollmentId, cohortId).
-- Legacy attempts (isLegacy = true) are excluded so historical data remains valid.
CREATE UNIQUE INDEX IF NOT EXISTS "LearningAttempt_enrollmentId_cohortId_official_key"
ON "LearningAttempt" ("enrollmentId", "cohortId")
WHERE "isLegacy" = false AND "cohortId" IS NOT NULL;
