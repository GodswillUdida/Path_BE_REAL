-- Forward-only: uniqueness for official cohort-scoped LearningAttempts.
-- Safe when no duplicate (enrollmentId, cohortId) rows exist for non-legacy attempts.
-- Run a pre-check before applying:
--   SELECT "enrollmentId", "cohortId", COUNT(*)
--   FROM "LearningAttempt"
--   WHERE "cohortId" IS NOT NULL AND "isLegacy" = false
--   GROUP BY 1, 2 HAVING COUNT(*) > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "LearningAttempt_enrollmentId_cohortId_official_key"
ON "LearningAttempt" ("enrollmentId", "cohortId")
WHERE "cohortId" IS NOT NULL AND "isLegacy" = false;
