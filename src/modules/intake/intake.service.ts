import { Prisma, PrismaClient, ApplicantStatus } from "@prisma/client";
import {
  insertApplicantWithProfile,
  deleteApplicant,
  existsByEmail,
  findApplicantByEmail,
  findUserIdentityByEmail,
  findUserIdentityById,
  getApplicantById,
  getCountByStatus,
  listApplicants,
  updateApplicant,
  updateApplicantStatus,
  validateApplicantSelection,
} from "./intake.repo";
import {
  CreateApplicantInput,
  UpdateApplicantInput,
  ListApplicantsQuery,
  ApplicantResponse,
} from "./intake.types";
import { badRequest, conflict, forbidden, unauthorized } from "@/utils/errors";

import { resolveApplicantPaperSelection } from "./intake.selection";
import { hashPassword } from "@/utils/hash";
import { sessionUserSelect } from "@/modules/auth/auth.select";

const normalizeEmail = (email: string) => email.trim().toLowerCase();

const formatApplicantResponse = (
  applicant: NonNullable<Awaited<ReturnType<typeof getApplicantById>>>,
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
        registrationSource: applicant.studentProfile.registrationSource,
        userId: applicant.studentProfile.userId,
      }
    : null,
});

export type RegisterOutcome = {
  kind: "registered";
  applicant: ApplicantResponse;
  /** Present only when this request created a new account and session. */
  sessionUser?: Awaited<ReturnType<typeof getSessionUserForApplication>>;
};

async function getSessionUserForApplication(tx: Prisma.TransactionClient, userId: string) {
  return tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: sessionUserSelect,
  });
}

/**
 * Application submission creates the applicant and registered-student profile
 * immediately. Email ownership verification is intentionally deferred.
 *
 * Anonymous applicants choose a password in the application form and receive
 * a session after the account, applicant and profile are committed atomically.
 * Existing accounts must sign in before applying; we never link accounts by
 * an unverified email address.
 */
export const registerApplicantService = async (
  prisma: PrismaClient,
  input: CreateApplicantInput,
  ctx: { sessionUserId?: string; ipAddress?: string } = {},
): Promise<RegisterOutcome> => {
  const email = normalizeEmail(input.email);
  input = { ...input, email };

  await validateApplicantSelection(prisma, input);

  if (!ctx.sessionUserId) {
    const password = input.password;
    if (!password) {
      throw badRequest("Password is required to create your account", {
        code: "PASSWORD_REQUIRED",
      });
    }

    const existingUser = await findUserIdentityByEmail(prisma, email);
    if (existingUser) {
      throw conflict("An account with this email already exists. Please log in before applying.", {
        code: "LOGIN_REQUIRED",
      });
    }

    const existingApplicant = await findApplicantByEmail(prisma, email);
    if (existingApplicant) {
      throw conflict("An application with this email already exists", {
        code: "APPLICANT_ALREADY_EXISTS",
      });
    }

    const passwordHash = await hashPassword(password);

    try {
      const created = await prisma.$transaction(
        async (tx) => {
          const user = await tx.user.create({
            data: {
              name: input.fullName,
              email,
              // Email verification is deferred. Do not represent this address
              // as verified; application-created accounts have a scoped login
              // exception in the authentication service.
              emailVerified: false,
              accounts: {
                create: {
                  provider: "credentials",
                  providerId: email,
                  password: passwordHash,
                },
              },
            },
            select: { id: true },
          });

          const paperSelections = await resolveApplicantPaperSelection(
            tx,
            input.programId,
            input.papers,
          );
          const applicant = await insertApplicantWithProfile(
            tx,
            input,
            user.id,
            paperSelections,
          );
          const sessionUser = await getSessionUserForApplication(tx, user.id);

          return { applicant, sessionUser };
        },
        { maxWait: 5_000, timeout: 15_000 },
      );

      return {
        kind: "registered",
        applicant: formatApplicantResponse(created.applicant),
        sessionUser: created.sessionUser,
      };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw conflict("An account with this email already exists. Please log in before applying.", {
          code: "LOGIN_REQUIRED",
        });
      }
      throw err;
    }
  }

  const sessionUser = await findUserIdentityById(prisma, ctx.sessionUserId);
  if (!sessionUser) throw unauthorized("Invalid session");
  if (normalizeEmail(sessionUser.email) !== email) {
    throw badRequest("Application email must match the signed-in account", {
      code: "EMAIL_MISMATCH",
    });
  }

  // A valid session alone is not proof of mailbox ownership. Only verified
  // accounts may use the immediate signed-in application path; unverified
  // applicants must complete the pending-registration email challenge.
  if (!sessionUser.emailVerified) {
    throw forbidden("Verify your email address before submitting an application");
  }

  const existingApplicant = await findApplicantByEmail(prisma, email);
  if (existingApplicant) {
    if (existingApplicant.userId === sessionUser.id && existingApplicant.studentProfile) {
      return { kind: "registered", applicant: formatApplicantResponse(existingApplicant) };
    }
    throw conflict("An application with this email already exists", {
      code: "APPLICANT_ALREADY_EXISTS",
    });
  }

  const applicant = await prisma.$transaction(async (tx) => {
    const paperSelections = await resolveApplicantPaperSelection(
      tx,
      input.programId,
      input.papers,
    );
    return insertApplicantWithProfile(tx, input, sessionUser.id, paperSelections);
  });

  return { kind: "registered", applicant: formatApplicantResponse(applicant) };
};

export const getApplicantService = async (
  prisma: PrismaClient,
  id: string,
): Promise<ApplicantResponse> => {
  const applicant = await getApplicantById(prisma, id);
  if (!applicant) throw badRequest("Applicant not found");
  return formatApplicantResponse(applicant);
};

export const listApplicantsService = async (
  prisma: PrismaClient,
  query: ListApplicantsQuery,
) => {
  const page = query.page || 1;
  const limit = query.limit || 10;
  const result = await listApplicants(prisma, { ...query, page, limit });
  return {
    data: result.data.map((a) => formatApplicantResponse(a)),
    pagination: result.pagination,
  };
};

export const updateApplicantService = async (
  prisma: PrismaClient,
  id: string,
  input: UpdateApplicantInput,
): Promise<ApplicantResponse> => {
  const existing = await getApplicantById(prisma, id);
  if (!existing) throw badRequest("Applicant not found");

  if (
    input.programId !== undefined &&
    input.programId !== existing.programId &&
    input.papers === undefined
  ) {
    throw badRequest("Select the courses for the new programme", {
      code: "PAPERS_REQUIRED_FOR_PROGRAM_CHANGE",
    });
  }

  if (input.email && normalizeEmail(input.email) !== existing.email) {
    const duplicate = await existsByEmail(prisma, normalizeEmail(input.email));
    if (duplicate) {
      throw conflict("Email already in use", { code: "EMAIL_ALREADY_IN_USE" });
    }
  }

  await prisma.$transaction(async (tx) => {
    const effectiveProgramId = input.programId ?? existing.programId;
    const paperSelections =
      input.papers !== undefined
        ? await resolveApplicantPaperSelection(
            tx,
            effectiveProgramId ?? "",
            input.papers,
          )
        : undefined;
    await updateApplicant(tx, id, input, paperSelections);
  });
  const fullUpdated = await getApplicantById(prisma, id);
  return formatApplicantResponse(fullUpdated!);
};

export const updateApplicantStatusService = async (
  prisma: PrismaClient,
  id: string,
  newStatus: ApplicantStatus,
  _adminId: string,
): Promise<ApplicantResponse> => {
  const applicant = await getApplicantById(prisma, id);
  if (!applicant) throw badRequest("Applicant not found");
  await updateApplicantStatus(prisma, id, newStatus);
  const fullUpdated = await getApplicantById(prisma, id);
  return formatApplicantResponse(fullUpdated!);
};

export const deleteApplicantService = async (
  prisma: PrismaClient,
  id: string,
): Promise<{ success: boolean }> => {
  const applicant = await getApplicantById(prisma, id);
  if (!applicant) throw badRequest("Applicant not found");
  await deleteApplicant(prisma, id);
  return { success: true };
};

export const getStatsService = async (prisma: PrismaClient) => {
  const countByStatus = await getCountByStatus(prisma);
  const stats = {
    total: 0,
    pending: 0,
    reviewed: 0,
    approved: 0,
    rejected: 0,
  };
  countByStatus.forEach((item) => {
    stats.total += item._count;
    const key = item.status.toLowerCase() as keyof typeof stats;
    if (key in stats) stats[key] = item._count;
  });
  return stats;
};
