
import { Prisma, PrismaClient, ApplicantStatus } from "@prisma/client";

import {
  deleteApplicant,
  existsByEmail,
  findApplicantByEmail,
  findUserIdentityById,
  getApplicantById,
  getCountByStatus,
  listApplicants,
  updateApplicant,
  updateApplicantStatus,
  validateApplicantSelection,
  insertApplicantWithProfile,
} from "./intake.repo";

import {
  CreateApplicantInput,
  UpdateApplicantInput,
  ListApplicantsQuery,
  ApplicantResponse,
} from "./intake.types";

import {
  startPendingRegistration,
  type PendingStarted,
} from "./pending-registration.service";

import { resolveApplicantPaperSelection } from "./intake.selection";

import {
  badRequest,
  conflict,
  forbidden,
  unauthorized,
} from "@/utils/errors";

const normalizeEmail = (email: string) => email.trim().toLowerCase();

type ApplicantRecord = NonNullable<
  Awaited<ReturnType<typeof getApplicantById>>
>;

const formatApplicantResponse = (
  applicant: ApplicantRecord,
): ApplicantResponse => ({
  id: applicant.id,
  fullName: applicant.fullName,
  email: applicant.email,
  phone: applicant.phone,
  address: applicant.address,
  lectureCenter: applicant.lectureCenter,
  previousCenter: applicant.previousCenter,
  isNewStudent: applicant.isNewStudent,
  level: applicant.level,
  careerChallenges: applicant.careerChallenges,
  referredBy: applicant.referredBy,
  documents: applicant.documents || [],
  status: applicant.status,
  userId: applicant.userId,
  programId: applicant.programId,
  learningMode: applicant.learningMode,
  program: applicant.program,
  cohortOfferId: applicant.cohortOfferId,
  approvedAt: applicant.approvedAt,
  autoApproved: applicant.autoApproved,
  createdAt: applicant.createdAt,
  updatedAt: applicant.updatedAt,
  papers: applicant.papers || [],
  employment: applicant.employment || undefined,
  sponsor: applicant.sponsor || undefined,
  studentProfile: applicant.studentProfile
    ? {
        id: applicant.studentProfile.id,
        status: applicant.studentProfile.status,
        registrationSource:
          applicant.studentProfile.registrationSource,
        userId: applicant.studentProfile.userId,
      }
    : null,
});

/**
 * Anonymous registration does not create an account or Applicant.
 * It creates a pending registration and sends an email verification code.
 *
 * Signed-in registration requires:
 * - A valid existing account.
 * - A verified email address.
 * - The application email to match the account email.
 *
 * The Applicant and StudentProfile are created atomically.
 */
export type RegisterOutcome =
  | {
      kind: "pending_verification";
      pending: PendingStarted;
    }
  | {
      kind: "registered";
      applicant: ApplicantResponse;
    };

export const registerApplicantService = async (
  prisma: PrismaClient,
  input: CreateApplicantInput,
  ctx: {
    sessionUserId?: string;
    ipAddress?: string;
  } = {},
): Promise<RegisterOutcome> => {
  const email = normalizeEmail(input.email);
  const application = { ...input, email };

  // Anonymous applicants must prove email ownership before an account
  // or application is created.
  if (!ctx.sessionUserId) {
    await validateApplicantSelection(prisma, application);

    const pending = await startPendingRegistration(
      prisma,
      application,
      { ipAddress: ctx.ipAddress },
    );

    return {
      kind: "pending_verification",
      pending,
    };
  }

  // Existing account application.
  const user = await findUserIdentityById(
    prisma,
    ctx.sessionUserId,
  );

  if (!user) {
    throw unauthorized("Invalid session");
  }

  if (!user.emailVerified) {
    throw forbidden(
      "Verify your email address before submitting an application",
    );
  }

  if (normalizeEmail(user.email) !== email) {
    throw badRequest(
      "Application email must match the signed-in account",
      { code: "EMAIL_MISMATCH" },
    );
  }

  const existingApplicant = await findApplicantByEmail(
    prisma,
    email,
  );

  if (existingApplicant) {
    if (
      existingApplicant.userId === user.id &&
      existingApplicant.studentProfile
    ) {
      return {
        kind: "registered",
        applicant: formatApplicantResponse(existingApplicant),
      };
    }

    throw conflict(
      "An application with this email already exists",
      { code: "APPLICANT_ALREADY_EXISTS" },
    );
  }

  // Resolve and validate the submitted selection inside the same
  // transaction that creates the Applicant and StudentProfile.
  const applicant = await prisma.$transaction(
    async (tx) => {
      await validateApplicantSelection(tx, application);

      const paperSelections =
        await resolveApplicantPaperSelection(
          tx,
          application.programId,
          application.papers,
        );

      return insertApplicantWithProfile(
        tx,
        application,
        user.id,
        paperSelections,
      );
    },
    {
      maxWait: 5_000,
      timeout: 15_000,
    },
  );

  return {
    kind: "registered",
    applicant: formatApplicantResponse(applicant),
  };
};

export const getApplicantService = async (
  prisma: PrismaClient,
  id: string,
): Promise<ApplicantResponse> => {
  const applicant = await getApplicantById(prisma, id);

  if (!applicant) {
    throw badRequest("Applicant not found", {
      code: "APPLICANT_NOT_FOUND",
    });
  }

  return formatApplicantResponse(applicant);
};

export const listApplicantsService = async (
  prisma: PrismaClient,
  query: ListApplicantsQuery,
) => {
  const page = query.page ?? 1;
  const limit = query.limit ?? 10;

  const result = await listApplicants(prisma, {
    ...query,
    page,
    limit,
  });

  return {
    data: result.data.map(formatApplicantResponse),
    pagination: result.pagination,
  };
};

export const updateApplicantService = async (
  prisma: PrismaClient,
  id: string,
  input: UpdateApplicantInput,
): Promise<ApplicantResponse> => {
  const existing = await getApplicantById(prisma, id);

  if (!existing) {
    throw badRequest("Applicant not found", {
      code: "APPLICANT_NOT_FOUND",
    });
  }

  const normalizedInput = {
    ...input,
    ...(input.email !== undefined
      ? { email: normalizeEmail(input.email) }
      : {}),
  };

  if (
    normalizedInput.programId !== undefined &&
    normalizedInput.programId !== existing.programId &&
    normalizedInput.papers === undefined
  ) {
    throw badRequest(
      "Select the courses for the new programme",
      { code: "PAPERS_REQUIRED_FOR_PROGRAM_CHANGE" },
    );
  }

  if (
    normalizedInput.email &&
    normalizedInput.email !== normalizeEmail(existing.email)
  ) {
    const duplicate = await existsByEmail(
      prisma,
      normalizedInput.email,
    );

    if (duplicate) {
      throw conflict("Email already in use", {
        code: "EMAIL_ALREADY_IN_USE",
      });
    }
  }

  await prisma.$transaction(
    async (tx) => {
      const effectiveProgramId =
        normalizedInput.programId ?? existing.programId;

      const paperSelections =
        normalizedInput.papers !== undefined
          ? await resolveApplicantPaperSelection(
              tx,
              effectiveProgramId ?? "",
              normalizedInput.papers,
            )
          : undefined;

      await updateApplicant(
        tx,
        id,
        normalizedInput,
        paperSelections,
      );
    },
    {
      maxWait: 5_000,
      timeout: 15_000,
    },
  );

  const updated = await getApplicantById(prisma, id);

  if (!updated) {
    throw new Error("APPLICANT_UPDATE_FAILED");
  }

  return formatApplicantResponse(updated);
};

export const updateApplicantStatusService = async (
  prisma: PrismaClient,
  id: string,
  newStatus: ApplicantStatus,
  _adminId: string,
): Promise<ApplicantResponse> => {
  const existing = await getApplicantById(prisma, id);

  if (!existing) {
    throw badRequest("Applicant not found", {
      code: "APPLICANT_NOT_FOUND",
    });
  }

  await prisma.$transaction((tx) =>
    updateApplicantStatus(tx, id, newStatus, _adminId),
  );

  const updated = await getApplicantById(prisma, id);

  if (!updated) {
    throw new Error("APPLICANT_STATUS_UPDATE_FAILED");
  }

  return formatApplicantResponse(updated);
};

export const deleteApplicantService = async (
  prisma: PrismaClient,
  id: string,
): Promise<{ success: boolean }> => {
  const applicant = await getApplicantById(prisma, id);

  if (!applicant) {
    throw badRequest("Applicant not found", {
      code: "APPLICANT_NOT_FOUND",
    });
  }

  await deleteApplicant(prisma, id);

  return { success: true };
};

export const getStatsService = async (
  prisma: PrismaClient,
) => {
  const countByStatus = await getCountByStatus(prisma);

  const stats = {
    total: 0,
    pending: 0,
    reviewed: 0,
    approved: 0,
    rejected: 0,
  };

  for (const item of countByStatus) {
    stats.total += item._count;

    const key = item.status.toLowerCase() as keyof typeof stats;

    if (key in stats) {
      stats[key] = item._count;
    }
  }

  return stats;
};
