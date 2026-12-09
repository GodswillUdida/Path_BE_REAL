-- Explicit learning delivery mode for cohorts and applicant intent.
-- Existing cohorts retain their historical physical-class meaning; new applicants
-- default to online unless they explicitly choose another mode.
CREATE TYPE "LearningMode" AS ENUM ('ONLINE', 'PHYSICAL', 'HYBRID');

ALTER TABLE "Cohort"
  ADD COLUMN "learningMode" "LearningMode" NOT NULL DEFAULT 'PHYSICAL';

ALTER TABLE "Applicant"
  ADD COLUMN "learningMode" "LearningMode" NOT NULL DEFAULT 'ONLINE',
  ADD COLUMN "programId" TEXT;

UPDATE "Applicant" AS applicant
SET "learningMode" = cohort."learningMode"
FROM "CohortOffer" AS offer
JOIN "Cohort" AS cohort ON cohort."id" = offer."cohortId"
WHERE applicant."cohortOfferId" = offer."id";

ALTER TABLE "Applicant"
  ADD CONSTRAINT "Applicant_programId_fkey"
  FOREIGN KEY ("programId") REFERENCES "Program"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Applicant_programId_idx" ON "Applicant"("programId");
CREATE INDEX "Applicant_learningMode_idx" ON "Applicant"("learningMode");
