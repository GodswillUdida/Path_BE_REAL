/**
 * LearningAttempt ownership and legacy backfill (Phase 2).
 *
 * Creates one legacy attempt per Enrollment that has Progress, Certificate,
 * or will need attempt-scoped history. Does not delete or rewrite IDs.
 */

import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import logger from "@/utils/logger";

/**
 * Ensure a LearningAttempt exists for the enrollment.
 * If multiple attempts exist, returns the legacy one preferentially,
 * otherwise the most recently created — callers must not assume a single
 * "active" attempt without an explicit selection policy.
 */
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
 * Idempotent backfill: enrollments with Progress or Certificates get a
 * legacy attempt; Progress.attemptId and Certificate.attemptId are set
 * when null. Preserves all existing IDs and timestamps.
 */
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
          { certificate: { isNot: null } },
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

        if (e.certificate && !e.certificate.attemptId) {
          await tx.certificate.update({
            where: { id: e.certificate.id },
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

/**
 * Resolve attempt for new progress writes.
 * Prefer an explicit attemptId from the caller; otherwise use the single
 * non-abandoned attempt if exactly one exists; otherwise require the client
 * to specify (do not arbitrary-pick among multiple).
 */
export async function resolveAttemptForProgress(
  tx: Prisma.TransactionClient,
  enrollmentId: string,
  explicitAttemptId?: string,
): Promise<string> {
  if (explicitAttemptId) {
    const a = await tx.learningAttempt.findFirst({
      where: { id: explicitAttemptId, enrollmentId },
      select: { id: true },
    });
    if (!a) throw new Error("LearningAttempt not found for enrollment");
    return a.id;
  }

  const attempts = await tx.learningAttempt.findMany({
    where: { enrollmentId, status: { not: "ABANDONED" } },
    select: { id: true, isLegacy: true },
    orderBy: { createdAt: "asc" },
  });

  if (attempts.length === 0) {
    const { id } = await ensureLegacyAttempt(tx, enrollmentId);
    return id;
  }
  if (attempts.length === 1) return attempts[0].id;

  const legacy = attempts.find((a) => a.isLegacy);
  if (legacy) return legacy.id;

  throw new Error(
    "Multiple LearningAttempts exist; explicit attemptId is required",
  );
}
