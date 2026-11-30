import prisma from "@/lib/prisma";
import { forbidden, badRequest } from "../../utils/errors";
import {
  suspendEnrollment,
  restoreEnrollment,
  revokeEnrollment,
  EnrollmentLifecycleError,
} from "./enrollment.commands";
import { canManageEnrollment } from "../access/access.policy";

function ensureAdmin(
  actor: { id: string; role: string },
  action: "suspend" | "restore" | "revoke",
) {
  if (!canManageEnrollment(actor, action)) {
    throw forbidden("Insufficient permissions for enrollment lifecycle action");
  }
}

function mapLifecycleError(e: unknown): never {
  if (e instanceof EnrollmentLifecycleError) {
    if (e.code === "ENROLLMENT_NOT_FOUND") throw badRequest(e.message);
    throw badRequest(e.message);
  }
  throw e;
}

export async function suspendEnrollmentService(
  actor: { id: string; role: string },
  input: { userId: string; courseId: string; reason: string },
) {
  ensureAdmin(actor, "suspend");
  if (!input.reason?.trim()) throw badRequest("reason is required");

  try {
    return await prisma.$transaction(async (tx) => {
      const outcome = await suspendEnrollment(tx, {
        userId: input.userId,
        courseId: input.courseId,
        suspendedById: actor.id,
        reason: input.reason.trim(),
      });

      await tx.adminAuditLog.create({
        data: {
          adminId: actor.id,
          action: "ENROLLMENT_SUSPENDED",
          targetType: "Enrollment",
          targetId: outcome.enrollmentId,
          metadata: {
            userId: input.userId,
            courseId: input.courseId,
            reason: input.reason,
            suspensionId: outcome.suspensionId,
            before: {
              status: outcome.before.status,
              expiresAt: outcome.before.expiresAt?.toISOString() ?? null,
            },
            after: {
              status: outcome.after.status,
              expiresAt: outcome.after.expiresAt?.toISOString() ?? null,
            },
          },
        },
      });
      return outcome;
    });
  } catch (e) {
    mapLifecycleError(e);
  }
}

export async function restoreEnrollmentService(
  actor: { id: string; role: string },
  input: {
    userId: string;
    courseId: string;
    restoreReason?: string;
    compensatoryDays?: number;
  },
) {
  ensureAdmin(actor, "restore");
  if ((input.compensatoryDays ?? 0) > 0 && !input.restoreReason?.trim()) {
    throw badRequest("restoreReason is required when granting compensatoryDays");
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const outcome = await restoreEnrollment(tx, {
        userId: input.userId,
        courseId: input.courseId,
        restoredById: actor.id,
        restoreReason: input.restoreReason?.trim(),
        compensatoryDays: input.compensatoryDays,
      });

      await tx.adminAuditLog.create({
        data: {
          adminId: actor.id,
          action: "ENROLLMENT_RESTORED",
          targetType: "Enrollment",
          targetId: outcome.enrollmentId,
          metadata: {
            userId: input.userId,
            courseId: input.courseId,
            suspensionId: outcome.suspensionId,
            restoreReason: input.restoreReason ?? null,
            compensatoryDays: input.compensatoryDays ?? null,
            restoredToExpired: outcome.restoredToExpired,
            before: {
              status: outcome.before.status,
              expiresAt: outcome.before.expiresAt?.toISOString() ?? null,
            },
            after: {
              status: outcome.after.status,
              expiresAt: outcome.after.expiresAt?.toISOString() ?? null,
            },
          },
        },
      });
      return outcome;
    });
  } catch (e) {
    mapLifecycleError(e);
  }
}

export async function revokeEnrollmentService(
  actor: { id: string; role: string },
  input: { userId: string; courseId: string; reason: string },
) {
  ensureAdmin(actor, "revoke");
  if (!input.reason?.trim()) throw badRequest("reason is required");

  try {
    return await prisma.$transaction(async (tx) => {
      const outcome = await revokeEnrollment(tx, {
        userId: input.userId,
        courseId: input.courseId,
        revokedById: actor.id,
        reason: input.reason.trim(),
      });

      await tx.adminAuditLog.create({
        data: {
          adminId: actor.id,
          action: "ENROLLMENT_REVOKED",
          targetType: "Enrollment",
          targetId: outcome.enrollmentId,
          metadata: {
            userId: input.userId,
            courseId: input.courseId,
            reason: input.reason,
            before: {
              status: outcome.before.status,
              expiresAt: outcome.before.expiresAt?.toISOString() ?? null,
            },
            after: {
              status: outcome.after.status,
              expiresAt: outcome.after.expiresAt?.toISOString() ?? null,
            },
          },
        },
      });
      return outcome;
    });
  } catch (e) {
    mapLifecycleError(e);
  }
}
