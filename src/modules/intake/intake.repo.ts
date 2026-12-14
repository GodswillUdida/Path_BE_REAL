
import {
  PrismaClient,
  ApplicantStatus,
  StudentRegistrationSource,
  StudentStatus,
  type Prisma,
} from "@prisma/client";

import {
  CreateApplicantInput,
  UpdateApplicantInput,
  ListApplicantsQuery,
  PaginatedResponse,
} from "./intake.types";

import { badRequest } from "@/utils/errors";

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

type ApplicantSelectionInput = Pick<
  CreateApplicantInput,
  "programId" | "learningMode" | "papers" | "cohortOfferId"
>;

type PaperSelection = {
  courseId: string;
  paperName: string;
};

/**
 * Resolves and validates the programme/course/cohort selection.
 *
 * Returns course snapshots in the same order as the submitted course IDs.
 * This function can run against either PrismaClient or a transaction client.
 */
async function resolveApplicantSelection(
  db: Db,
  input: ApplicantSelectionInput,
): Promise<PaperSelection[]> {
  const program = await db.program.findFirst({
    where: {
      id: input.programId,
      status: "PUBLISHED",
      deletedAt: null,
    },
    select: { id: true },
  });

  if (!program) {
    throw badRequest("Select an available published programme", {
      code: "PROGRAM_UNAVAILABLE",
    });
  }

  const courseIds = input.papers ?? [];
  const uniqueCourseIds = [...new Set(courseIds)];

  if (uniqueCourseIds.length !== courseIds.length) {
    throw badRequest("Duplicate courses are not allowed", {
      code: "DUPLICATE_COURSES",
    });
  }

  const courses = await db.course.findMany({
    where: {
      id: { in: uniqueCourseIds },
      status: "PUBLISHED",
      deletedAt: null,
      programs: {
        some: { programId: input.programId },
      },
    },
    select: {
      id: true,
      title: true,
    },
  });

  if (courses.length !== uniqueCourseIds.length) {
    throw badRequest(
      "Select courses that belong to the chosen published programme",
      { code: "INVALID_PROGRAM_COURSES" },
    );
  }

  const coursesById = new Map(
    courses.map((course) => [course.id, course]),
  );

  const paperSelections = uniqueCourseIds.map((courseId) => {
    const course = coursesById.get(courseId);

    if (!course) {
      throw badRequest("One or more selected courses are unavailable", {
        code: "INVALID_PROGRAM_COURSES",
      });
    }

    return {
      courseId: course.id,
      paperName: course.title,
    };
  });

  if (input.cohortOfferId) {
    const offer = await db.cohortOffer.findFirst({
      where: {
        id: input.cohortOfferId,
        isActive: true,
        cohort: {
          deletedAt: null,
          status: { in: ["UPCOMING", "ACTIVE"] },
        },
      },
      select: {
        opensAt: true,
        closesAt: true,
        includesCourseAccess: true,
        cohort: {
          select: {
            learningMode: true,
            courses: {
              select: { courseId: true },
            },
          },
        },
      },
    });

    const now = new Date();

    if (
      !offer ||
      (offer.opensAt !== null && offer.opensAt > now) ||
      (offer.closesAt !== null && offer.closesAt <= now)
    ) {
      throw badRequest("The selected cohort offer is no longer available", {
        code: "COHORT_OFFER_UNAVAILABLE",
      });
    }

    if (offer.cohort.learningMode !== input.learningMode) {
      throw badRequest(
        "The selected cohort does not support this learning mode",
        { code: "COHORT_MODE_MISMATCH" },
      );
    }

    if (offer.includesCourseAccess) {
      const cohortCourseIds = new Set(
        offer.cohort.courses.map((course) => course.courseId),
      );

      const allCoursesBelongToCohort = uniqueCourseIds.every((courseId) =>
        cohortCourseIds.has(courseId),
      );

      if (!allCoursesBelongToCohort) {
        throw badRequest(
          "The selected courses must be assigned to the chosen cohort offer",
          { code: "COHORT_COURSES_MISMATCH" },
        );
      }
    }
  }

  return paperSelections;
}

/**
 * Backwards-compatible validation entry point.
 *
 * Prefer resolving selections inside the transaction that creates or updates
 * the applicant. This method is useful for early validation before creating
 * a pending registration.
 */
export async function validateApplicantSelection(
  db: Db,
  input: ApplicantSelectionInput,
): Promise<void> {
  await resolveApplicantSelection(db, input);
}

const applicantDetailSelect = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  address: true,
  lectureCenter: true,
  previousCenter: true,
  isNewStudent: true,
  level: true,
  careerChallenges: true,
  referredBy: true,
  documents: true,
  status: true,
  userId: true,
  programId: true,
  learningMode: true,
  program: {
    select: {
      id: true,
      title: true,
      slug: true,
    },
  },
  cohortOfferId: true,
  approvedAt: true,
  autoApproved: true,
  createdAt: true,
  updatedAt: true,
  papers: {
    select: {
      id: true,
      paperName: true,
      courseId: true,
      course: {
        select: {
          id: true,
          title: true,
          code: true,
        },
      },
    },
  },
  employment: {
    select: {
      id: true,
      placeOfWork: true,
      position: true,
    },
  },
  sponsor: {
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      location: true,
      workplace: true,
    },
  },
  studentProfile: {
    select: {
      id: true,
      status: true,
      registrationSource: true,
      userId: true,
    },
  },
} satisfies Prisma.ApplicantSelect;

export type ApplicantDetail = Prisma.ApplicantGetPayload<{
  select: typeof applicantDetailSelect;
}>;

/**
 * Creates an Applicant and links an ACTIVE StudentProfile.
 *
 * Must run inside the caller's transaction. The caller is responsible for
 * creating the verified User and credentials in that same transaction.
 *
 * Existing StudentProfile status and registration provenance are preserved.
 * This operation never creates CohortMember or Enrollment records.
 */
export async function insertApplicantWithProfile(
  tx: Tx,
  data: CreateApplicantInput,
  userId: string,
  // Retained temporarily for compatibility with existing callers.
  // Selection snapshots are deliberately resolved again inside this
  // transaction so stale pre-transaction data cannot be trusted.
  _paperSelections?: PaperSelection[],
): Promise<ApplicantDetail> {
  const existingProfile = await tx.studentProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      applicantId: true,
    },
  });

  // Make retries idempotent when this user already has an application.
  if (existingProfile?.applicantId) {
    const existingApplicant = await tx.applicant.findUnique({
      where: { id: existingProfile.applicantId },
      select: applicantDetailSelect,
    });

    if (existingApplicant) {
      return existingApplicant;
    }
  }

  // Revalidate and resolve inside the transaction. This is especially
  // important when finalizing a pending email registration.
  const paperSelections = await resolveApplicantSelection(tx, data);

  const applicant = await tx.applicant.create({
    data: {
      fullName: data.fullName,
      email: data.email,
      phone: data.phone,
      address: data.address,
      lectureCenter: data.lectureCenter || null,
      previousCenter: data.previousCenter || null,
      isNewStudent: data.isNewStudent,
      programId: data.programId,
      learningMode: data.learningMode,
      level: data.level || null,
      careerChallenges: data.careerChallenges || null,
      referredBy: data.referredBy || null,
      documents: data.documents || [],
      status: ApplicantStatus.PENDING,
      userId,
      cohortOfferId: data.cohortOfferId || null,
      papers: {
        createMany: {
          data: paperSelections,
        },
      },
      employment: data.employment
        ? {
            create: {
              placeOfWork: data.employment.placeOfWork || null,
              position: data.employment.position || null,
            },
          }
        : undefined,
      sponsor: data.sponsor
        ? {
            create: {
              name: data.sponsor.name || null,
              phone: data.sponsor.phone || null,
              email: data.sponsor.email || null,
              location: data.sponsor.location || null,
              workplace: data.sponsor.workplace || null,
            },
          }
        : undefined,
    },
    select: { id: true },
  });

  await tx.studentProfile.upsert({
    where: { userId },
    create: {
      userId,
      applicantId: applicant.id,
      registrationSource: StudentRegistrationSource.APPLICATION,
      status: StudentStatus.ACTIVE,
    },
    // Never reactivate an existing profile or rewrite its original
    // registration provenance when an application is submitted.
    update: {
      applicantId: applicant.id,
    },
  });

  const fullApplicant = await tx.applicant.findUnique({
    where: { id: applicant.id },
    select: applicantDetailSelect,
  });

  if (!fullApplicant) {
    throw new Error("APPLICANT_CREATE_FAILED");
  }

  return fullApplicant;
}

/**
 * Convenience wrapper for callers that do not already own a transaction.
 */
export async function createApplicantWithProfile(
  prisma: PrismaClient,
  data: CreateApplicantInput,
  userId: string,
): Promise<ApplicantDetail> {
  return prisma.$transaction((tx) =>
    insertApplicantWithProfile(tx, data, userId),
  );
}

export async function getApplicantById(
  prisma: PrismaClient,
  id: string,
) {
  return prisma.applicant.findUnique({
    where: { id },
    select: applicantDetailSelect,
  });
}

export async function existsByEmail(
  prisma: PrismaClient,
  email: string,
): Promise<boolean> {
  const result = await prisma.applicant.findFirst({
    where: { email },
    select: { id: true },
  });

  return result !== null;
}

export async function findApplicantByEmail(
  prisma: PrismaClient,
  email: string,
): Promise<ApplicantDetail | null> {
  return prisma.applicant.findFirst({
    where: { email },
    select: applicantDetailSelect,
  });
}

export async function listApplicants(
  prisma: PrismaClient,
  query: ListApplicantsQuery & {
    page: number;
    limit: number;
  },
): Promise<PaginatedResponse<ApplicantDetail>> {
  const skip = (query.page - 1) * query.limit;
  const where: Prisma.ApplicantWhereInput = {};

  if (query.status) {
    where.status = query.status;
  }

  if (query.search) {
    where.OR = [
      {
        fullName: {
          contains: query.search,
          mode: "insensitive",
        },
      },
      {
        email: {
          contains: query.search,
          mode: "insensitive",
        },
      },
      {
        phone: {
          contains: query.search,
          mode: "insensitive",
        },
      },
    ];
  }

  const orderBy: Prisma.ApplicantOrderByWithRelationInput = {};

  if (query.sortBy) {
    orderBy[query.sortBy] = query.sortOrder ?? "desc";
  }

  const [applicants, total] = await Promise.all([
    prisma.applicant.findMany({
      where,
      select: applicantDetailSelect,
      skip,
      take: query.limit,
      orderBy,
    }),
    prisma.applicant.count({ where }),
  ]);

  return {
    data: applicants,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.ceil(total / query.limit),
    },
  };
}

/**
 * Updates an applicant and its related records.
 *
 * Must run inside the caller's transaction.
 * Programme/course/cohort changes are validated before the update commits.
 */
export async function updateApplicant(
  tx: Tx,
  id: string,
  data: UpdateApplicantInput,
  // Retained temporarily for compatibility with existing callers.
  // The repository resolves authoritative snapshots itself.
  _paperSelections?: PaperSelection[],
) {
  const {
    employment,
    sponsor,
    papers,
    programId,
    ...mainData
  } = data;

  const current = await tx.applicant.findUnique({
    where: { id },
    select: {
      programId: true,
      learningMode: true,
      cohortOfferId: true,
      papers: {
        select: {
          courseId: true,
        },
      },
    },
  });

  if (!current) {
    throw badRequest("Applicant not found", {
      code: "APPLICANT_NOT_FOUND",
    });
  }

  const effectiveProgramId = programId ?? current.programId;
  const effectiveLearningMode = data.learningMode ?? current.learningMode;
  const effectiveCohortOfferId =
    data.cohortOfferId ?? current.cohortOfferId;

  const programChanged =
    programId !== undefined && programId !== current.programId;

  if (programChanged && papers === undefined) {
    throw badRequest(
      "Reselect the courses when changing an applicant’s programme",
      { code: "COURSES_REQUIRED_FOR_PROGRAM_CHANGE" },
    );
  }

  const selectionChanged =
    papers !== undefined ||
    programChanged ||
    (data.learningMode !== undefined &&
      data.learningMode !== current.learningMode) ||
    (data.cohortOfferId !== undefined &&
      data.cohortOfferId !== current.cohortOfferId);

  let resolvedPaperSelections: PaperSelection[] | undefined;

  if (selectionChanged) {
    if (!effectiveProgramId) {
      throw badRequest(
        "A programme is required when updating the applicant's selection",
        { code: "PROGRAM_REQUIRED" },
      );
    }

    const effectiveCourseIds =
      papers ??
      current.papers.map((paper) => {
        if (!paper.courseId) {
          throw badRequest(
            "Reselect the courses because this application contains legacy course records",
            { code: "COURSE_RESELECTION_REQUIRED" },
          );
        }

        return paper.courseId;
      });

    resolvedPaperSelections = await resolveApplicantSelection(tx, {
      programId: effectiveProgramId,
      learningMode: effectiveLearningMode,
      cohortOfferId: effectiveCohortOfferId ?? undefined,
      papers: effectiveCourseIds,
    });
  }

  const applicant = await tx.applicant.update({
    where: { id },
    data: {
      ...mainData,
      ...(programId !== undefined ? { programId } : {}),
    },
  });

  if (employment !== undefined) {
    const existingEmployment = await tx.employmentInfo.findUnique({
      where: { applicantId: id },
    });

    if (existingEmployment) {
      await tx.employmentInfo.update({
        where: { id: existingEmployment.id },
        data: employment,
      });
    } else if (
      Object.values(employment).some((value) => value !== undefined)
    ) {
      await tx.employmentInfo.create({
        data: {
          applicantId: id,
          ...employment,
        },
      });
    }
  }

  if (sponsor !== undefined) {
    const existingSponsor = await tx.sponsorInfo.findUnique({
      where: { applicantId: id },
    });

    if (existingSponsor) {
      await tx.sponsorInfo.update({
        where: { id: existingSponsor.id },
        data: sponsor,
      });
    } else if (
      Object.values(sponsor).some((value) => value !== undefined)
    ) {
      await tx.sponsorInfo.create({
        data: {
          applicantId: id,
          ...sponsor,
        },
      });
    }
  }

  if (papers !== undefined) {
    await tx.applicantPaper.deleteMany({
      where: { applicantId: id },
    });

    if (resolvedPaperSelections && resolvedPaperSelections.length > 0) {
      await tx.applicantPaper.createMany({
        data: resolvedPaperSelections.map((paper) => ({
          applicantId: id,
          ...paper,
        })),
      });
    }
  }

  return applicant;
}

export async function updateApplicantStatus(
  tx: Tx,
  id: string,
  status: ApplicantStatus,
  adminId: string,
) {
  const current = await tx.applicant.findUnique({
    where: { id },
    select: { status: true },
  });

  if (!current) {
    throw badRequest("Applicant not found", {
      code: "APPLICANT_NOT_FOUND",
    });
  }

  const data: Prisma.ApplicantUpdateInput = { status };

  if (status === ApplicantStatus.APPROVED) {
    data.approvedAt = new Date();
  } else {
    data.approvedAt = null;
  }

  const updated = await tx.applicant.update({
    where: { id },
    data,
    select: {
      id: true,
      email: true,
      status: true,
      updatedAt: true,
    },
  });

  await tx.adminAuditLog.create({
    data: {
      adminId,
      action: "APPLICANT_STATUS_CHANGED",
      targetType: "Applicant",
      targetId: id,
      metadata: {
        before: { status: current.status },
        after: { status: updated.status },
      },
    },
    select: { id: true },
  });

  return updated;
}

export async function deleteApplicant(
  prisma: PrismaClient,
  id: string,
) {
  return prisma.applicant.delete({
    where: { id },
    select: { id: true },
  });
}

export async function getCountByStatus(prisma: PrismaClient) {
  return prisma.applicant.groupBy({
    by: ["status"],
    _count: true,
  });
}

export async function findUserIdentityByEmail(
  prisma: PrismaClient,
  email: string,
) {
  return prisma.user.findUnique({
    where: {
      email,
      deletedAt: null,
    },
    select: {
      id: true,
      email: true,
      emailVerified: true,
      name: true,
      studentProfile: {
        select: {
          id: true,
          status: true,
          applicantId: true,
        },
      },
    },
  });
}

export async function findUserIdentityById(
  prisma: PrismaClient,
  id: string,
) {
  return prisma.user.findUnique({
    where: {
      id,
      deletedAt: null,
    },
    select: {
      id: true,
      email: true,
      emailVerified: true,
      name: true,
      studentProfile: {
        select: {
          id: true,
          status: true,
          applicantId: true,
        },
      },
    },
  });
}
