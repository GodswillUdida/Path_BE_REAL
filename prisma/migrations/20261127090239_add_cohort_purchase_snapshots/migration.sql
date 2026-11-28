-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "cohortEndsAt" TIMESTAMP(3),
ADD COLUMN     "includedCourseIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "includesCourseAccess" BOOLEAN;
