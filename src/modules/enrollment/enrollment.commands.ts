/**
 * enrollment.commands.ts
 *
 * THE ONLY place enrollments are created or have their access window
 * changed. Purchases (payment fulfillment) and admin grants both go
 * through here, so renewal / extension / reactivation semantics cannot
 * drift between the two paths.
 *
 * Phase 2: SUSPENDED and REVOKED are never auto-reactivated by payment.
 * Suspension/restore/revoke are explicit admin transitions with durable
 * EnrollmentSuspension records.
 *
 * LearningAttempt: course purchase/repurchase never creates attempts.
 * Official cohort-seat grants ensure a cohort-scoped attempt in the same
 * transaction (idempotent).
 */

import type { EnrollmentStatus, Prisma } from "@prisma/client";
import { ensureOfficialCohortAttempt } from "./enrollment.attempt.service";

const DAY_MS = 86_400_000;

export type AccessRequest =
  | { kind: "lifetime" }
  | { kind: "days"; days: number }
  | { kind: "until"; at: Date };

interface Existing {
  id: string;
  status: EnrollmentStatus;
  expiresAt: Date | null;
}

async function lockAndLoad(
  tx: Prisma.TransactionClient,
  userId: string,
  courseId: string,
): Promise<Existing | null> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${userId}:${courseId}`}, 0))`;
  return tx.enrollment.findUnique({
    where: { userId_courseId: { userId, courseId } },
    select: { id: true, status: true, expiresAt: true },
  });
}

export function computeNextExpiry(
  existing: Existing | null,
  req: AccessRequest,
  now: Date,
): Date | null {
  if (req.kind === "lifetime") return null;
  if (existing && existing.expiresAt === null) return null;

  const current = existing?.expiresAt ?? null;

  if (req.kind === "days") {
    const base = current && current > now ? current : now;
    return new Date(base.getTime() + req.days * DAY_MS);
  }
  return current && current > req.at ? current : req.at;
}

const sameInstant = (a: Date | null, b: Date | null): boolean =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

export class EnrollmentLifecycleError extends Error {
  code: string;
  enrollmentId?: string;
  status?: EnrollmentStatus;

  constructor(message: string, code: string, enrollmentId?: string, status?: EnrollmentStatus) {
    super(message);
    this.name = "EnrollmentLifecycleError";
    this.code = code;
    this.enrollmentId = enrollmentId;
    this.status = status;
  }
}

// ── PURCHASE ────────────────────────────────────────────────────────────────

export async function upsertEnrollmentForCourse(
  tx: Prisma.TransactionClient,
  params: {
    userId: string;
    courseId: string;
    pricingId: string;
    orderItemId: string;
    orderId: string;
    accessDurationDays: number | null;
    bonusDays?: number;
  },
): Promise<{ id: string; isNew: boolean }> {
  const existing = await lockAndLoad(tx, params.userId, params.courseId);
  const now = new Date();

  if (existing && (existing.status === "SUSPENDED" || existing.status === "REVOKED")) {
    throw new EnrollmentLifecycleError(
      `Cannot fulfill purchase: enrollment is ${existing.status}`,
      "ENROLLMENT_LIFECYCLE_BLOCKED",
      existing.id,
      existing.status,
    );
  }

  const req: AccessRequest =
    params.accessDurationDays === null
      ? { kind: "lifetime" }
      : { kind: "days", days: params.accessDurationDays + (params.bonusDays ?? 0) };
  const expiresAt = computeNextExpiry(existing, req, now);

  if (!existing) {
    const created = await tx.enrollment.create({
      data: {
        userId: params.userId,
        courseId: params.courseId,
        source: "PURCHASE",
        pricingId: params.pricingId,
        orderItemId: params.orderItemId,
        orderId: params.orderId,
        status: "ACTIVE",
        startedAt: now,
        expiresAt,
      },
      select: { id: true },
    });
    // Intentionally no LearningAttempt — purchase/repurchase never creates attempts.
    return { id: created.id, isNew: true };
  }

  await tx.enrollment.update({
    where: { id: existing.id },
    data: {
      pricingId: params.pricingId,
      orderId: params.orderId,
      status: "ACTIVE",
      expiresAt,
    },
  });
  return { id: existing.id, isNew: false };
}

// ── ADMIN GRANT ─────────────────────────────────────────────────────────────

export interface AccessSnapshot {
  status: EnrollmentStatus;
  expiresAt: Date | null;
}

export interface GrantOutcome {
  id: string;
  isNew: boolean;
  changed: boolean;
  before: AccessSnapshot | null;
  after: AccessSnapshot;
}

export async function grantEnrollmentForCourse(
  tx: Prisma.TransactionClient,
  params: {
    userId: string;
    courseId: string;
    grantedById: string;
    reason: string;
    access: AccessRequest;
  },
): Promise<GrantOutcome> {
  const existing = await lockAndLoad(tx, params.userId, params.courseId);
  const now = new Date();
  const expiresAt = computeNextExpiry(existing, params.access, now);

  if (!existing) {
    const created = await tx.enrollment.create({
      data: {
        userId: params.userId,
        courseId: params.courseId,
        source: "ADMIN_GRANT",
        grantedById: params.grantedById,
        grantReason: params.reason,
        status: "ACTIVE",
        startedAt: now,
        expiresAt,
      },
      select: { id: true },
    });
    return {
      id: created.id,
      isNew: true,
      changed: true,
      before: null,
      after: { status: "ACTIVE", expiresAt },
    };
  }

  const before: AccessSnapshot = { status: existing.status, expiresAt: existing.expiresAt };
  const after: AccessSnapshot = { status: "ACTIVE", expiresAt };
  const changed = before.status !== after.status || !sameInstant(before.expiresAt, after.expiresAt);

  if (changed) {
    await tx.enrollment.update({
      where: { id: existing.id },
      data: { status: after.status, expiresAt: after.expiresAt },
    });
  }
  return { id: existing.id, isNew: false, changed, before, after };
}

// ── COHORT SEAT ─────────────────────────────────────────────────────────────

export async function grantCohortSeatEnrollment(
  tx: Prisma.TransactionClient,
  params: { userId: string; courseId: string; cohortId: string; until: Date | null },
): Promise<{ id: string; isNew: boolean }> {
  const existing = await lockAndLoad(tx, params.userId, params.courseId);
  const now = new Date();
  const req: AccessRequest =
    params.until === null ? { kind: "lifetime" } : { kind: "until", at: params.until };
  const expiresAt = computeNextExpiry(existing, req, now);

  if (existing && (existing.status === "SUSPENDED" || existing.status === "REVOKED")) {
    throw new EnrollmentLifecycleError(
      `Cannot fulfill cohort seat: enrollment is ${existing.status}`,
      "ENROLLMENT_LIFECYCLE_BLOCKED",
      existing.id,
      existing.status,
    );
  }

  let enrollmentId: string;
  let isNew: boolean;

  if (!existing) {
    const created = await tx.enrollment.create({
      data: {
        userId: params.userId,
        courseId: params.courseId,
        source: "COHORT_SEAT",
        cohortId: params.cohortId,
        status: "ACTIVE",
        startedAt: now,
        expiresAt,
      },
      select: { id: true },
    });
    enrollmentId = created.id;
    isNew = true;
  } else {
    if (existing.status !== "ACTIVE" || !sameInstant(existing.expiresAt, expiresAt)) {
      await tx.enrollment.update({
        where: { id: existing.id },
        data: { status: "ACTIVE", expiresAt, cohortId: params.cohortId },
      });
    }
    enrollmentId = existing.id;
    isNew = false;
  }

  // Official cohort-scoped attempt — same transaction as membership entitlement.
  await ensureOfficialCohortAttempt(tx, {
    enrollmentId,
    cohortId: params.cohortId,
  });

  return { id: enrollmentId, isNew };
}

// ── SUSPEND / RESTORE / REVOKE ──────────────────────────────────────────────

export interface SuspensionOutcome {
  enrollmentId: string;
  suspensionId: string;
  before: AccessSnapshot;
  after: AccessSnapshot;
}

export async function suspendEnrollment(
  tx: Prisma.TransactionClient,
  params: { userId: string; courseId: string; suspendedById: string; reason: string },
): Promise<SuspensionOutcome> {
  const existing = await lockAndLoad(tx, params.userId, params.courseId);
  if (!existing) {
    throw new EnrollmentLifecycleError("Enrollment not found", "ENROLLMENT_NOT_FOUND");
  }
  if (existing.status === "SUSPENDED") {
    throw new EnrollmentLifecycleError("Enrollment is already suspended", "ALREADY_SUSPENDED", existing.id);
  }
  if (existing.status === "REVOKED") {
    throw new EnrollmentLifecycleError("Cannot suspend a revoked enrollment", "INVALID_TRANSITION", existing.id);
  }

  await tx.enrollmentSuspension.updateMany({
    where: { enrollmentId: existing.id, status: "OPEN" },
    data: { status: "SUPERSEDED" },
  });

  const suspension = await tx.enrollmentSuspension.create({
    data: {
      enrollmentId: existing.id,
      previousStatus: existing.status,
      previousExpiresAt: existing.expiresAt,
      reason: params.reason,
      suspendedById: params.suspendedById,
      status: "OPEN",
    },
    select: { id: true },
  });

  await tx.enrollment.update({
    where: { id: existing.id },
    data: { status: "SUSPENDED" },
  });

  return {
    enrollmentId: existing.id,
    suspensionId: suspension.id,
    before: { status: existing.status, expiresAt: existing.expiresAt },
    after: { status: "SUSPENDED", expiresAt: existing.expiresAt },
  };
}

export interface RestoreOutcome {
  enrollmentId: string;
  suspensionId: string;
  before: AccessSnapshot;
  after: AccessSnapshot;
  restoredToExpired: boolean;
}

/**
 * Restore rules:
 * - If previous expiry passed during suspension and no compensatoryDays → EXPIRED.
 * - Never auto-activate an expired entitlement.
 * - Compensatory days require restoreReason (validated by service).
 */
export async function restoreEnrollment(
  tx: Prisma.TransactionClient,
  params: {
    userId: string;
    courseId: string;
    restoredById: string;
    restoreReason?: string;
    compensatoryDays?: number;
  },
): Promise<RestoreOutcome> {
  const existing = await lockAndLoad(tx, params.userId, params.courseId);
  if (!existing) {
    throw new EnrollmentLifecycleError("Enrollment not found", "ENROLLMENT_NOT_FOUND");
  }
  if (existing.status !== "SUSPENDED") {
    throw new EnrollmentLifecycleError("Enrollment is not suspended", "NOT_SUSPENDED", existing.id);
  }

  const open = await tx.enrollmentSuspension.findFirst({
    where: { enrollmentId: existing.id, status: "OPEN" },
    orderBy: { suspendedAt: "desc" },
  });
  if (!open) {
    throw new EnrollmentLifecycleError("No open suspension record", "NO_OPEN_SUSPENSION", existing.id);
  }

  if ((params.compensatoryDays ?? 0) > 0 && !params.restoreReason?.trim()) {
    throw new EnrollmentLifecycleError(
      "compensatoryDays requires restoreReason",
      "REASON_REQUIRED",
      existing.id,
    );
  }

  const now = new Date();
  let nextStatus: EnrollmentStatus = open.previousStatus;
  let nextExpires = open.previousExpiresAt;

  if (open.previousStatus === "ACTIVE") {
    const expiredDuringSuspension = nextExpires !== null && nextExpires <= now;
    if (params.compensatoryDays && params.compensatoryDays > 0) {
      const base = nextExpires && nextExpires > now ? nextExpires : now;
      nextExpires = new Date(base.getTime() + params.compensatoryDays * DAY_MS);
      nextStatus = "ACTIVE";
    } else if (expiredDuringSuspension) {
      nextStatus = "EXPIRED";
    } else {
      nextStatus = "ACTIVE";
    }
  } else if (open.previousStatus === "EXPIRED") {
    if (params.compensatoryDays && params.compensatoryDays > 0) {
      nextExpires = new Date(now.getTime() + params.compensatoryDays * DAY_MS);
      nextStatus = "ACTIVE";
    } else {
      nextStatus = "EXPIRED";
      nextExpires = open.previousExpiresAt;
    }
  }

  await tx.enrollment.update({
    where: { id: existing.id },
    data: { status: nextStatus, expiresAt: nextExpires },
  });

  await tx.enrollmentSuspension.update({
    where: { id: open.id },
    data: {
      status: "RESTORED",
      restoredAt: now,
      restoredById: params.restoredById,
      compensatoryDays: params.compensatoryDays ?? null,
      restoreReason: params.restoreReason ?? null,
    },
  });

  return {
    enrollmentId: existing.id,
    suspensionId: open.id,
    before: { status: "SUSPENDED", expiresAt: existing.expiresAt },
    after: { status: nextStatus, expiresAt: nextExpires },
    restoredToExpired: nextStatus === "EXPIRED",
  };
}

export interface RevokeOutcome {
  enrollmentId: string;
  before: AccessSnapshot;
  after: AccessSnapshot;
}

export async function revokeEnrollment(
  tx: Prisma.TransactionClient,
  params: { userId: string; courseId: string; revokedById: string; reason: string },
): Promise<RevokeOutcome> {
  const existing = await lockAndLoad(tx, params.userId, params.courseId);
  if (!existing) {
    throw new EnrollmentLifecycleError("Enrollment not found", "ENROLLMENT_NOT_FOUND");
  }
  if (existing.status === "REVOKED") {
    return {
      enrollmentId: existing.id,
      before: { status: "REVOKED", expiresAt: existing.expiresAt },
      after: { status: "REVOKED", expiresAt: existing.expiresAt },
    };
  }

  await tx.enrollmentSuspension.updateMany({
    where: { enrollmentId: existing.id, status: "OPEN" },
    data: { status: "SUPERSEDED" },
  });

  await tx.enrollment.update({
    where: { id: existing.id },
    data: { status: "REVOKED" },
  });

  return {
    enrollmentId: existing.id,
    before: { status: existing.status, expiresAt: existing.expiresAt },
    after: { status: "REVOKED", expiresAt: existing.expiresAt },
  };
}
