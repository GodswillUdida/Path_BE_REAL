/**
 * community.access.ts
 *
 * Authoritative community access decisions for a cohort.
 * Builds on Phase 2 access.policy — does not reimplement enrollment rules.
 *
 * Rules (from schema architecture notes):
 *   admin/superadmin  -> any cohort (manage + participate)
 *   instructor        -> assigned cohorts only
 *   student           -> ACTIVE StudentProfile + ACTIVE CohortMember (not expired)
 *   completionPolicy  -> READ_ONLY limits students to read after cohort ends
 *
 * Course enrollment never grants community access.
 */

import type { PrismaClient, Prisma } from "@prisma/client";
import { forbidden, notFound } from "@/utils/errors";
import {
  canAccessCohort,
  canManageCohortOperations,
  isAssignedInstructor,
  hasActiveOverride,
} from "@/modules/access/access.policy";
import * as repo from "./community.repo";
import type {
  AccessDecision,
  CommunityAction,
  CommunityActor,
  MembershipSnapshot,
} from "./community.types";

type Db = PrismaClient | Prisma.TransactionClient;

function isStaff(role: string): boolean {
  return role === "admin" || role === "superadmin";
}

export function evaluateMembership(
  snap: MembershipSnapshot,
  actor: CommunityActor,
  action: CommunityAction,
  now: Date = new Date(),
): AccessDecision {
  if (snap.cohortDeletedAt) {
    return { allowed: false, reason: "COHORT_DELETED" };
  }

  if (isStaff(actor.role)) {
    return {
      allowed: true,
      canPost: true,
      canModerate: true,
      canManage: true,
      readOnly: false,
    };
  }

  if (snap.cohortStatus === "CANCELLED" || snap.cohortStatus === "ARCHIVED") {
    return { allowed: false, reason: "COHORT_CLOSED" };
  }

  if (actor.role === "instructor") {
    if (!snap.isInstructor) {
      return { allowed: false, reason: "NOT_ASSIGNED_INSTRUCTOR" };
    }
    const manage = action === "MANAGE" || action === "MODERATE";
    return {
      allowed: true,
      canPost: true,
      canModerate: true,
      canManage: manage || action === "MANAGE",
      readOnly: false,
    };
  }

  if (snap.profileStatus !== "ACTIVE") {
    return { allowed: false, reason: "PROFILE_INACTIVE" };
  }
  if (snap.memberStatus !== "ACTIVE") {
    return { allowed: false, reason: "MEMBERSHIP_INACTIVE" };
  }
  if (snap.memberExpiresAt !== null && snap.memberExpiresAt <= now) {
    return { allowed: false, reason: "MEMBERSHIP_EXPIRED" };
  }

  const completed =
    snap.cohortStatus === "COMPLETED" ||
    (snap.cohortEndsAt !== null && snap.cohortEndsAt <= now);

  if (completed) {
    if (snap.completionPolicy === "CLOSED") {
      return { allowed: false, reason: "COHORT_CLOSED" };
    }
    if (snap.completionPolicy === "READ_ONLY") {
      const readOk = action === "READ" || action === "CONTENT_READ";
      return {
        allowed: readOk,
        reason: readOk ? undefined : "READ_ONLY_POLICY",
        readOnly: true,
        canPost: false,
        canModerate: false,
        canManage: false,
      };
    }
  }

  const muted =
    snap.chatMutedUntil !== null && snap.chatMutedUntil > now;

  if (action === "POST" && muted) {
    return {
      allowed: false,
      reason: "CHAT_MUTED",
      readOnly: true,
      canPost: false,
    };
  }

  const canPost = !muted;
  return {
    allowed: true,
    readOnly: !canPost,
    canPost,
    canModerate: false,
    canManage: false,
  };
}

export async function resolveCohortAccess(
  db: Db,
  actor: CommunityActor,
  cohortId: string,
  action: CommunityAction = "PARTICIPATE",
  now: Date = new Date(),
): Promise<AccessDecision> {
  if (await hasActiveOverride(db, actor.id, "COHORT", cohortId, action, now)) {
    return {
      allowed: true,
      canPost: true,
      canModerate: isStaff(actor.role) || actor.role === "instructor",
      canManage: isStaff(actor.role),
    };
  }

  if (isStaff(actor.role)) {
    const exists = await repo.cohortExists(db, cohortId);
    if (!exists) return { allowed: false, reason: "COHORT_NOT_FOUND" };
    return {
      allowed: true,
      canPost: true,
      canModerate: true,
      canManage: true,
    };
  }

  const snap = await repo.loadMembershipSnapshot(db, cohortId, actor.id);
  if (!snap) return { allowed: false, reason: "COHORT_NOT_FOUND" };
  return evaluateMembership(snap, actor, action, now);
}

export async function requireCommunityAccess(
  db: Db,
  actor: CommunityActor,
  cohortId: string,
  action: CommunityAction = "PARTICIPATE",
  now: Date = new Date(),
): Promise<AccessDecision> {
  const decision = await resolveCohortAccess(db, actor, cohortId, action, now);
  if (!decision.allowed) {
    if (decision.reason === "COHORT_NOT_FOUND") {
      throw notFound("Cohort not found");
    }
    throw forbidden(
      decision.reason === "CHAT_MUTED"
        ? "You are muted in this cohort chat"
        : "You do not have access to this cohort community",
    );
  }
  return decision;
}

export async function requireCohortManage(
  db: Db,
  actor: CommunityActor,
  cohortId: string,
): Promise<void> {
  if (isStaff(actor.role)) {
    const exists = await repo.cohortExists(db, cohortId);
    if (!exists) throw notFound("Cohort not found");
    return;
  }
  const assigned = await isAssignedInstructor(db, cohortId, actor.id);
  if (!canManageCohortOperations(actor, assigned)) {
    throw forbidden("You cannot manage this cohort");
  }
}

export { canAccessCohort };
