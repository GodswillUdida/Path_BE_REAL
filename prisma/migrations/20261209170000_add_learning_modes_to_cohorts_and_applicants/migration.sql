
-- Explicit learning delivery mode for cohorts and applicant intent.
-- Existing cohorts retain their historical physical-class meaning;
-- new applicants default to online unless they explicitly choose another mode.

CREATE TYPE "LearningMode" AS ENUM ('ONLINE', 'PHYSICAL', 'HYBRID');

ALTER TABLE "Cohort"
  ADD COLUMN "learningMode" "LearningMode" NOT NULL DEFAULT 'PHYSICAL';

ALTER TABLE "Applicant"
  ADD COLUMN "learningMode" "LearningMode" NOT NULL DEFAULT 'ONLINE';

-- Preserve the delivery mode of applicants already associated with a cohort offer.
UPDATE "Applicant" AS applicant
SET "learningMode" = cohort."learningMode"
FROM "CohortOffer" AS offer
JOIN "Cohort" AS cohort ON cohort."id" = offer."cohortId"
WHERE applicant."cohortOfferId" = offer."id";

CREATE INDEX "Applicant_learningMode_idx"
  ON "Applicant"("learningMode");
