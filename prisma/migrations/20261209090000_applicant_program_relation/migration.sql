-- Preserve legacy applications while requiring programId in the new application API.
ALTER TABLE "Applicant"
ADD COLUMN "programId" TEXT;

CREATE INDEX "Applicant_programId_idx"
ON "Applicant"("programId");

ALTER TABLE "Applicant"
ADD CONSTRAINT "Applicant_programId_fkey"
FOREIGN KEY ("programId")
REFERENCES "Program"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;
