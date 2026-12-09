import type { Prisma } from "@prisma/client";
import { badRequest } from "@/utils/errors";

export interface ApplicantPaperSelection {
  courseId: string;
  paperName: string;
}

/**
 * Resolve the selected course IDs against the published academic programme.
 * The returned course title is stored as a snapshot in ApplicantPaper.paperName.
 *
 * This runs inside the same transaction as application persistence so the
 * validated selection and the application write share one database snapshot.
 */
export async function resolveApplicantPaperSelection(
  tx: Prisma.TransactionClient,
  programId: string,
  courseIds: string[],
): Promise<ApplicantPaperSelection[]> {
  const uniqueCourseIds = [...new Set(courseIds)];

  if (!programId) {
    throw badRequest("A programme is required for an application", {
      code: "PROGRAM_REQUIRED",
    });
  }

  if (uniqueCourseIds.length === 0 || uniqueCourseIds.length !== courseIds.length) {
    throw badRequest("Select at least one unique course", {
      code: "INVALID_COURSE_SELECTION",
    });
  }

  const program = await tx.program.findFirst({
    where: {
      id: programId,
      status: "PUBLISHED",
      deletedAt: null,
    },
    select: { id: true },
  });

  if (!program) {
    throw badRequest("The selected programme is unavailable", {
      code: "PROGRAM_NOT_AVAILABLE",
    });
  }

  const programCourses = await tx.programCourse.findMany({
    where: {
      programId,
      courseId: { in: uniqueCourseIds },
      course: {
        status: "PUBLISHED",
        deletedAt: null,
      },
    },
    select: {
      courseId: true,
      course: { select: { title: true } },
    },
  });

  if (programCourses.length !== uniqueCourseIds.length) {
    throw badRequest(
      "One or more selected courses are not available in the selected programme",
      { code: "INVALID_PROGRAM_COURSE_SELECTION" },
    );
  }

  const byCourseId = new Map(
    programCourses.map((item) => [item.courseId, item.course.title]),
  );

  return uniqueCourseIds.map((courseId) => ({
    courseId,
    paperName: byCourseId.get(courseId)!,
  }));
}
