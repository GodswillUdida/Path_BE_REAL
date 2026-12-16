/**
 * Centralized access policy (Phase 2).
 * Overrides only grant the specific resource+action they were created for.
 * They never bypass authentication or role capability checks.
 */

import type { PrismaClient, Prisma } from "@prisma/client";
import { forbidden } from "@/utils/errors";
import { hasActiveAccess } from "../enrollment/enrollment.access";

type Db = PrismaClient | Prisma.TransactionClient;

export const MAX_OVERRIDE_MS = 24 * 60 * 60 * 1000;

export async function hasActiveOverride(
  db: Db,
  userId: string,
  resourceType: "COURSE" | "TOPIC" | "COHORT" | "LIVE_SESSION",
  resourceId: string,
  action: string,
  now: Date = new Date(),
): Promise<boolean> {
  const row = await db.accessOverride.findFirst({
    where: {
      userId,
      resourceType,
      resourceId,
      allowedAction: action,
      revokedAt: null,
      expiresAt: { gt: now },
    },
    select: { id: true },
  });
  return row !== null;
}

/**
 * Course content access: ACTIVE enrollment within access window, or a
 * valid scoped AccessOverride. Does not consider role.admin (admins use
 * separate management endpoints).
 */
export async function canAccessCourse(
  db: Db,
  userId: string,
  courseId: string,
  action: string = "CONTENT_READ",
  now: Date = new Date(),
): Promise<boolean> {
  if (await hasActiveOverride(db, userId, "COURSE", courseId, action, now)) {
    return true;
  }

  const enrollment = await db.enrollment.findUnique({
    where: { userId_courseId: { userId, courseId } },
    select: { status: true, startedAt: true, expiresAt: true },
  });
  if (!enrollment) return false;
  return hasActiveAccess(enrollment, now);
}

export async function requireCourseAccess(
  db: Db,
  userId: string,
  courseId: string,
  action: string = "CONTENT_READ",
  now: Date = new Date(),
): Promise<void> {
  const ok = await canAccessCourse(db, userId, courseId, action, now);
  if (!ok) {
    throw forbidden("You do not have access to this course content");
  }
}

/**
 * Topic access resolves the parent course, then applies course policy.
 * Optional topic-level override is also honored.
 */
export async function canAccessTopic(
  db: Db,
  userId: string,
  topicId: string,
  action: string = "CONTENT_READ",
  now: Date = new Date(),
): Promise<boolean> {
  if (await hasActiveOverride(db, userId, "TOPIC", topicId, action, now)) {
    return true;
  }

  const topic = await db.topic.findFirst({
    where: { id: topicId, deletedAt: null },
    select: {
      id: true,
      module: { select: { courseId: true, deletedAt: true } },
    },
  });
  if (!topic || topic.module.deletedAt) return false;
  return canAccessCourse(db, userId, topic.module.courseId, action, now);
}

export async function requireTopicAccess(
  db: Db,
  userId: string,
  topicId: string,
  action: string = "CONTENT_READ",
  now: Date = new Date(),
): Promise<void> {
  const ok = await canAccessTopic(db, userId, topicId, action, now);
  if (!ok) {
    throw forbidden("You do not have access to this topic");
  }
}

export async function canAccessLiveSession(
  db: Db,
  userId: string,
  liveSessionId: string,
  action: string = "JOIN",
  now: Date = new Date(),
): Promise<boolean> {
  if (await hasActiveOverride(db, userId, "LIVE_SESSION", liveSessionId, action, now)) {
    return true;
  }

  // Live sessions are cohort-scoped via LiveSessionCohort when present.
  const links = await db.liveSessionCohort.findMany({
    where: { sessionId: liveSessionId },
    select: { cohortId: true },
  });
  if (links.length === 0) {
    // Unscoped live session: only override or host path (handled elsewhere).
    return false;
  }
  for (const link of links) {
    if (await canAccessCohort(db, userId, link.cohortId, "PARTICIPATE", now)) {
      return true;
    }
  }
  return false;
}

export async function canAccessCohort(
  db: Db,
  userId: string,
  cohortId: string,
  action: string = "PARTICIPATE",
  now: Date = new Date(),
): Promise<boolean> {
  if (await hasActiveOverride(db, userId, "COHORT", cohortId, action, now)) {
    return true;
  }

  const profile = await db.studentProfile.findUnique({
    where: { userId },
    select: { status: true },
  });
  if (!profile || profile.status !== "ACTIVE") return false;

  const member = await db.cohortMember.findUnique({
    where: { cohortId_userId: { cohortId, userId } },
    select: {
      status: true,
      expiresAt: true,
      cohort: { select: { status: true, completionPolicy: true, endsAt: true } },
    },
  });
  if (!member || member.status !== "ACTIVE") return false;
  if (member.expiresAt !== null && member.expiresAt <= now) return false;

  const cohort = member.cohort;
  const completed =
    cohort.status === "COMPLETED" || (cohort.endsAt !== null && cohort.endsAt <= now);

  if (completed) {
    if (cohort.completionPolicy === "CLOSED") return false;
    if (cohort.completionPolicy === "READ_ONLY") {
      return action === "READ" || action === "CONTENT_READ";
    }
  }
  return true;
}

export async function requireCohortAccess(
  db: Db,
  userId: string,
  cohortId: string,
  action: string = "PARTICIPATE",
  now: Date = new Date(),
): Promise<void> {
  const ok = await canAccessCohort(db, userId, cohortId, action, now);
  if (!ok) {
    throw forbidden("You do not have access to this cohort");
  }
}

/** Enrollment lifecycle is admin/superadmin only. Support may view. */
export function canManageEnrollment(
  actor: { id: string; role: string },
  action: "view" | "grant" | "renew" | "suspend" | "revoke" | "restore",
): boolean {
  if (actor.role === "superadmin" || actor.role === "admin") return true;
  if (actor.role === "support" && action === "view") return true;
  return false;
}

/**
 * Instructors may suspend CohortMembers only when assigned via CohortInstructor.
 * Instructors must never manage paid Enrollment lifecycle.
 */
export function canSuspendCohortMember(
  actor: { id: string; role: string },
  isAssignedInstructor: boolean,
): boolean {
  if (actor.role === "superadmin" || actor.role === "admin") return true;
  if (actor.role === "instructor" && isAssignedInstructor) return true;
  return false;
}

export function canCreateAccessOverride(actor: { role: string }): boolean {
  return actor.role === "superadmin" || actor.role === "admin";
}

/** Instructors may manage day-to-day cohort activity only when assigned. */
export function canManageCohortOperations(
  actor: { id: string; role: string },
  isAssignedInstructor: boolean,
): boolean {
  if (actor.role === "superadmin" || actor.role === "admin") return true;
  if (actor.role === "instructor" && isAssignedInstructor) return true;
  return false;
}

export async function isAssignedInstructor(
  db: Db,
  cohortId: string,
  userId: string,
): Promise<boolean> {
  const row = await db.cohortInstructor.findUnique({
    where: { cohortId_userId: { cohortId, userId } },
    select: { id: true },
  });
  return row !== null;
}

export function assertOverrideDuration(expiresAt: Date, createdAt: Date = new Date()): void {
  const ms = expiresAt.getTime() - createdAt.getTime();
  if (ms <= 0) {
    const err = new Error("Override expiresAt must be in the future") as Error & { code: string };
    err.code = "INVALID_OVERRIDE_EXPIRY";
    throw err;
  }
  if (ms > MAX_OVERRIDE_MS) {
    const err = new Error("Override duration exceeds 24h maximum") as Error & { code: string };
    err.code = "OVERRIDE_DURATION_EXCEEDED";
    throw err;
  }
}
