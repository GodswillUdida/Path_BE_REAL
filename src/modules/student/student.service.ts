import {
  CohortMemberSource,
  NotificationType,
  Prisma,
  StudentRegistrationSource,
  StudentStatus,
} from '@prisma/client';
import { studentRepo } from './student.repo';
import { conflict, notFound } from '@/utils/errors';
import { withTransaction } from '@/utils/withTransaction';
import { enqueueStudentImport } from './student.import.queue';
import prisma from '@/lib/prisma';

export const AUDIT_ACTIONS = {
  STUDENT_REGISTERED: 'STUDENT_REGISTERED',
  STUDENT_STATUS_CHANGED: 'STUDENT_STATUS_CHANGED',
  COHORT_MEMBER_ADDED: 'COHORT_MEMBER_ADDED',
  STUDENT_IMPORT_QUEUED: 'STUDENT_IMPORT_QUEUED',
} as const;

export interface RegisterStudentInput {
  email: string;
  name: string;
  phone?: string;
  studentCode?: string;
  cohortId?: string;
  source?: StudentRegistrationSource;
  importBatchId?: string;
}

interface StudentStatusAuditState {
  status: StudentStatus;
  statusReason: string | null;
}

interface StudentStatusAuditMetadata {
  before: StudentStatusAuditState;
  after: StudentStatusAuditState;
}

// For the bulk-import workflow, I recommend:
// 1. Create or identify the account.
// 2. Send an invitation/verification link.
// 3. Complete the email verification or account-activation flow.
// 4. Activate the StudentProfile according to the onboarding policy.
// 5. Add cohort membership only when the appropriate registration process permits it.
// This needs to use your existing authentication and verification flow, not introduce a second verification mechanism.

// Also, distinguish this admin-import workflow from your application workflow: your locked rule for applicants still requires verified email before finalizing the active StudentProfile.

export const studentService = {
  async registerStudent(actorId: string, input: RegisterStudentInput) {
    const source = input.source ?? StudentRegistrationSource.MANUAL;

    const result = await withTransaction(async (tx) => {
      if (input.cohortId) {
        const cohort = await tx.cohort.findFirst({
          where: { id: input.cohortId, deletedAt: null },
          select: { id: true, endsAt: true },
        });
        if (!cohort) {
          throw notFound('Target cohort not found');
        }
      }

      let user = await tx.user.findUnique({ where: { email: input.email } });
      if (user?.deletedAt) {
        throw notFound('User account is deleted');
      }

      if (!user) {
        user = await tx.user.create({
          data: {
            email: input.email,
            name: input.name,
            phone: input.phone ?? null,
            role: 'student',
            emailVerified: false,
          },
        });
      }

      const existingProfile = await tx.studentProfile.findUnique({
        where: { userId: user.id },
      });
      if (existingProfile) {
        throw  conflict('User already has a student profile');
      }

      const profile = await tx.studentProfile.create({
        data: {
          userId: user.id,
          studentCode: input.studentCode || null,
          status: StudentStatus.ACTIVE,
          registrationSource: source,
          registeredById: actorId,
          importBatchId: input.importBatchId ?? null,
        },
      });

      await tx.adminAuditLog.create({
        data: {
          adminId: actorId,
          action: AUDIT_ACTIONS.STUDENT_REGISTERED,
          targetType: 'StudentProfile',
          targetId: profile.id,
          metadata: {
            userId: user.id,
            source,
            studentCode: profile.studentCode,
            importBatchId: input.importBatchId ?? null,
          },
        },
      });

      if (input.cohortId) {
        await tx.cohortMember.upsert({
          where: {
            cohortId_userId: { cohortId: input.cohortId, userId: user.id },
          },
          create: {
            cohortId: input.cohortId,
            userId: user.id,
            source:
              source === StudentRegistrationSource.CSV_IMPORT
                ? CohortMemberSource.IMPORT
                : CohortMemberSource.ADMIN,
            status: 'ACTIVE',
          },
          update: {
            status: 'ACTIVE',
            leftAt: null,
          },
        });

        await tx.adminAuditLog.create({
          data: {
            adminId: actorId,
            action: AUDIT_ACTIONS.COHORT_MEMBER_ADDED,
            targetType: 'Cohort',
            targetId: input.cohortId,
            metadata: { userId: user.id, source },
          },
        });
      }

      // Idempotent in-app notification (Rule 17)
      await tx.notification.upsert({
        where: {
          userId_dedupeKey: {
            userId: user.id,
            dedupeKey: `student-registered:${profile.id}`,
          },
        },
        create: {
          userId: user.id,
          type: NotificationType.STUDENT_REGISTERED,
          title: 'Student Registration Confirmed',
          body: 'Your registered student profile is now active.',
          refType: 'StudentProfile',
          refId: profile.id,
          dedupeKey: `student-registered:${profile.id}`,
        },
        update: {},
      });

      return { profile, user };
    });

    return result;
  },

  async updateStatus(
    actorId: string,
    studentProfileId: string,
    nextStatus: StudentStatus,
    reason: string,
  ): Promise<Prisma.StudentProfileGetPayload<{}>> {
    return withTransaction(async (tx) => {
      const current = await tx.studentProfile.findUnique({
        where: { id: studentProfileId },
      });
      if (!current) {
        throw notFound('Student profile not found');
      }
      if (current.status === nextStatus) {
        return current;
      }

      const updated = await tx.studentProfile.update({
        where: { id: studentProfileId },
        data: {
          status: nextStatus,
          statusReason: reason,
          statusChangedAt: new Date(),
        },
      });

      // Rule 15: metadata MUST carry before/after values
      await tx.adminAuditLog.create({
        data: {
          adminId: actorId,
          action: AUDIT_ACTIONS.STUDENT_STATUS_CHANGED,
          targetType: 'StudentProfile',
          targetId: studentProfileId,
          metadata: {
            before: { status: current.status, statusReason: current.statusReason },
            after: { status: updated.status, statusReason: updated.statusReason },
          } satisfies StudentStatusAuditMetadata,
        },
      });

      return updated;
    });
  },

  async createImportBatch(
    actorId: string,
    input: { fileUrl: string; cohortId?: string; sendInvite: boolean },
  ) {
    if (input.cohortId) {
      const cohort = await prisma.cohort.findFirst({
        where: { id: input.cohortId, deletedAt: null },
        select: { id: true },
      });
      if (!cohort) {
        throw notFound('Target cohort not found');
      }
    }

    const batch = await prisma.studentImportBatch.create({
      data: {
        uploadedById: actorId,
        fileUrl: input.fileUrl,
        status: 'QUEUED',
        options: {
          cohortId: input.cohortId ?? null,
          sendInvite: input.sendInvite,
        } satisfies Prisma.InputJsonValue,
      },
    });

    await enqueueStudentImport(batch.id);
    return batch;
  },

  getMyProfile(userId: string) {
    return studentRepo.findByUserId(userId);
  },

  async getById(id: string) {
    const profile = await studentRepo.findById(id);
    if (!profile) throw notFound('Student profile not found');
    return profile;
  },

  listStudents: studentRepo.listCursor,

  async getImportBatch(batchId: string) {
    const batch = await studentRepo.findImportBatch(batchId);
    if (!batch) throw  notFound('Import batch not found');
    return batch;
  },
};