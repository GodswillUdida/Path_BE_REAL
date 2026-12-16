/**
 * LearningAttempt ownership, official cohort attempts, and progress resolution.
 *
 * Rules:
 * - Enrollment is the entitlement; LearningAttempt is the learning journey.
 * - Course repurchase must NOT create a new attempt.
 * - Official cohort/batch registration creates a cohort-scoped attempt
 *   (idempotent on enrollmentId + cohortId).
 * - New official attempts start as NOT_STARTED.
 * - First learning activity → IN_PROGRESS; completion → COMPLETED (immutable).
 * - When multiple non-abandoned attempts exist, progress writes require
 *   an explicit attemptId (no silent guessing).
 */

import { Prisma, type LearningAttemptStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import logger from "@/utils/logger";
import { badRequest, conflict, notFound } from "@/utils/errors";

export class AttemptError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "AttemptError";
    this.code = code;
  }
}

export async function ensureLegacyAttempt(
  tx: Prisma.TransactionClient,
  enrollmentId: string,
): Promise<{ id: string; created: boolean }> {
  const existing = await tx.learningAttempt.findFirst({
    where: { enrollmentId, isLegacy: true },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  if (existing) return { id: existing.id, created: false };

  const any = await tx.learningAttempt.findFirst({
    where: { enrollmentId },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  if (any) return { id: any.id, created: false };

  const created = await tx.learningAttempt.create({
    data: {
      enrollmentId,
      isLegacy: true,
      status: "IN_PROGRESS",
      startedAt: new Date(),
    },
    select: { id: true },
  });
  return { id: created.id, created: true };
}

/**
 * Official cohort-scoped attempt. Idempotent: one attempt per
 * (enrollmentId, cohortId). Does not create attempts on course repurchase.
 */
export async function ensureOfficialCohortAttempt(
  tx: Prisma.TransactionClient,
  params: { enrollmentId: string; cohortId: string },
): Promise<{ id: string; created: boolean; status: LearningAttemptStatus }> {
  const existing = await tx.learningAttempt.findFirst({
    where: {
      enrollmentId: params.enrollmentId,
      cohortId: params.cohortId,
      isLegacy: false,
    },
    select: { id: true, status: true },
    orderBy: { createdAt: "asc" },
  });
  if (existing) {
    return { id: existing.id, created: false, status: existing.status };
  }

  try {
    const created = await tx.learningAttempt.create({
      data: {
        enrollmentId: params.enrollmentId,
        cohortId: params.cohortId,
        isLegacy: false,
        status: "NOT_STARTED",
      },
      select: { id: true, status: true },
    });
    return { id: created.id, created: true, status: created.status };
  } catch (err) {
    // Concurrent activation / seat fulfillment under the unique
    // (enrollmentId, cohortId) partial index: treat as idempotent hit.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      const raced = await tx.learningAttempt.findFirst({
        where: {
          enrollmentId: params.enrollmentId,
          cohortId: params.cohortId,
          isLegacy: false,
        },
        select: { id: true, status: true },
        orderBy: { createdAt: "asc" },
      });
      if (raced) {
        return { id: raced.id, created: false, status: raced.status };
      }
    }
    throw err;
  }
}

/**
 * For each ACTIVE cohort member with an Enrollment on a cohort course,
 * ensure an official NOT_STARTED (or existing) attempt. Safe to re-run.
 */
export async function ensureAttemptsOnCohortActivation(
  tx: Prisma.TransactionClient,
  cohortId: string,
): Promise<{ members: number; attemptsCreated: number }> {
  const members = await tx.cohortMember.findMany({
    where: { cohortId, status: "ACTIVE" },
    select: { userId: true },
  });
  const courses = await tx.cohortCourse.findMany({
    where: { cohortId },
    select: { courseId: true },
  });
  if (members.length === 0 || courses.length === 0) {
    return { members: members.length, attemptsCreated: 0 };
  }

  const courseIds = courses.map((c) => c.courseId);
  const userIds = members.map((m) => m.userId);

  const enrollments = await tx.enrollment.findMany({
    where: {
      userId: { in: userIds },
      courseId: { in: courseIds },
      status: { in: ["ACTIVE", "EXPIRED"] },
    },
    select: { id: true, userId: true, courseId: true },
  });

  let attemptsCreated = 0;
  for (const e of enrollments) {
    const r = await ensureOfficialCohortAttempt(tx, {
      enrollmentId: e.id,
      cohortId,
    });
    if (r.created) attemptsCreated++;
  }
  return { members: members.length, attemptsCreated };
}

/** First learning activity: NOT_STARTED → IN_PROGRESS. Idempotent. */
export async function markAttemptInProgress(
  tx: Prisma.TransactionClient,
  attemptId: string,
): Promise<void> {
  const a = await tx.learningAttempt.findUnique({
    where: { id: attemptId },
    select: { id: true, status: true },
  });
  if (!a) throw new AttemptError("LearningAttempt not found", "ATTEMPT_NOT_FOUND");
  if (a.status === "COMPLETED") {
    throw new AttemptError("Completed attempts are immutable", "ATTEMPT_IMMUTABLE");
  }
  if (a.status === "ABANDONED") {
    throw new AttemptError("Abandoned attempts cannot be resumed", "ATTEMPT_ABANDONED");
  }
  if (a.status === "IN_PROGRESS") return;
  await tx.learningAttempt.update({
    where: { id: attemptId },
    data: { status: "IN_PROGRESS", startedAt: new Date() },
  });
}

/** Mark attempt COMPLETED. Idempotent if already completed. */
export async function completeAttempt(
  tx: Prisma.TransactionClient,
  attemptId: string,
): Promise<void> {
  const a = await tx.learningAttempt.findUnique({
    where: { id: attemptId },
    select: { id: true, status: true },
  });
  if (!a) throw new AttemptError("LearningAttempt not found", "ATTEMPT_NOT_FOUND");
  if (a.status === "COMPLETED") return;
  if (a.status === "ABANDONED") {
    throw new AttemptError("Abandoned attempts cannot be completed", "ATTEMPT_ABANDONED");
  }
  await tx.learningAttempt.update({
    where: { id: attemptId },
    data: { status: "COMPLETED", completedAt: new Date() },
  });
}

/**
 * Resolve attempt for progress writes.
 * Prefer explicit attemptId; otherwise single non-abandoned attempt;
 * if multiple, require explicit id (do not guess).
 */
export async function resolveAttemptForProgress(
  tx: Prisma.TransactionClient,
  enrollmentId: string,
  explicitAttemptId?: string,
): Promise<string> {
  if (explicitAttemptId) {
    const a = await tx.learningAttempt.findFirst({
      where: { id: explicitAttemptId, enrollmentId },
      select: { id: true, status: true },
    });
    if (!a) throw new AttemptError("LearningAttempt not found for enrollment", "ATTEMPT_NOT_FOUND");
    if (a.status === "COMPLETED") {
      throw new AttemptError("Completed attempts are immutable", "ATTEMPT_IMMUTABLE");
    }
    if (a.status === "ABANDONED") {
      throw new AttemptError("Abandoned attempts cannot receive progress", "ATTEMPT_ABANDONED");
    }
    return a.id;
  }

  const attempts = await tx.learningAttempt.findMany({
    where: { enrollmentId, status: { not: "ABANDONED" } },
    select: { id: true, isLegacy: true, status: true },
    orderBy: { createdAt: "asc" },
  });

  if (attempts.length === 0) {
    const { id } = await ensureLegacyAttempt(tx, enrollmentId);
    return id;
  }
  if (attempts.length === 1) return attempts[0].id;

  const legacy = attempts.find((a) => a.isLegacy);
  if (legacy && attempts.filter((a) => !a.isLegacy).length === 0) {
    return legacy.id;
  }

  throw new AttemptError(
    "Multiple LearningAttempts exist; explicit attemptId is required",
    "ATTEMPT_AMBIGUOUS",
  );
}

export async function backfillLegacyAttempts(batchSize = 100): Promise<{
  enrollmentsProcessed: number;
  attemptsCreated: number;
  progressLinked: number;
  certificatesLinked: number;
}> {
  let enrollmentsProcessed = 0;
  let attemptsCreated = 0;
  let progressLinked = 0;
  let certificatesLinked = 0;
  let cursor: string | undefined;

  for (;;) {
    const enrollments = await prisma.enrollment.findMany({
      where: {
        OR: [
          { progressRecords: { some: {} } },
          { certificate: { some: {} } },
        ],
      },
      select: {
        id: true,
        progressRecords: { select: { id: true, attemptId: true } },
        certificate: { select: { id: true, attemptId: true } },
      },
      take: batchSize,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: "asc" },
    });

    if (enrollments.length === 0) break;

    for (const e of enrollments) {
      await prisma.$transaction(async (tx) => {
        const { id: attemptId, created } = await ensureLegacyAttempt(tx, e.id);
        if (created) attemptsCreated++;

        const unlinkedProgress = e.progressRecords.filter((p) => !p.attemptId);
        if (unlinkedProgress.length > 0) {
          const r = await tx.progress.updateMany({
            where: { id: { in: unlinkedProgress.map((p) => p.id) }, attemptId: null },
            data: { attemptId },
          });
          progressLinked += r.count;
        }

        for (const certificate of e.certificate) {
          if (certificate.attemptId) continue;
          await tx.certificate.update({
            where: { id: certificate.id },
            data: { attemptId },
          });
          certificatesLinked++;
        }
      });
      enrollmentsProcessed++;
      cursor = e.id;
    }

    if (enrollments.length < batchSize) break;
  }

  logger.info("learningAttempt.backfill.complete", {
    enrollmentsProcessed,
    attemptsCreated,
    progressLinked,
    certificatesLinked,
  });

  return { enrollmentsProcessed, attemptsCreated, progressLinked, certificatesLinked };
}

export function rethrowAttemptError(e: unknown): never {
  if (e instanceof AttemptError) {
    if (e.code === "ATTEMPT_NOT_FOUND") throw notFound(e.message);
    if (e.code === "ATTEMPT_AMBIGUOUS") throw badRequest(e.message, { code: e.code });
    if (e.code === "ATTEMPT_IMMUTABLE" || e.code === "ATTEMPT_ABANDONED") {
      throw conflict(e.message, { code: e.code });
    }
  }
  throw e;
}
