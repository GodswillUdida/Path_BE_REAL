/**
 * community.service.ts — Orchestration for membership resolution and
 * eligible recipient fan-out. No Prisma imports.
 */

import prisma from "@/lib/prisma";
import type {
  CommunityActor,
  CommunityAction,
  AccessDecision,
  EligibleRecipient,
  MembershipSnapshot,
} from "./community.types";
import * as repo from "./community.repo";
import {
  evaluateMembership,
  resolveCohortAccess,
  requireCommunityAccess,
  requireCohortManage,
} from "./community.access";

export async function getMembership(
  cohortId: string,
  userId: string,
): Promise<MembershipSnapshot | null> {
  return repo.loadMembershipSnapshot(prisma, cohortId, userId);
}

export async function checkAccess(
  actor: CommunityActor,
  cohortId: string,
  action: CommunityAction = "PARTICIPATE",
): Promise<AccessDecision> {
  return resolveCohortAccess(prisma, actor, cohortId, action);
}

export async function assertAccess(
  actor: CommunityActor,
  cohortId: string,
  action: CommunityAction = "PARTICIPATE",
): Promise<AccessDecision> {
  return requireCommunityAccess(prisma, actor, cohortId, action);
}

export async function assertManage(
  actor: CommunityActor,
  cohortId: string,
): Promise<void> {
  return requireCohortManage(prisma, actor, cohortId);
}

export async function resolveEligibleRecipients(
  cohortId: string,
  now: Date = new Date(),
): Promise<EligibleRecipient[]> {
  const all: EligibleRecipient[] = [];
  let cursor: string | undefined;
  for (;;) {
    const batch = await repo.listEligibleMemberRecipients(prisma, cohortId, now, {
      take: 500,
      cursorUserId: cursor,
    });
    if (batch.length === 0) break;
    all.push(...batch);
    if (batch.length < 500) break;
    cursor = batch[batch.length - 1]!.userId;
  }
  return all;
}

export async function listMyCommunities(userId: string, now: Date = new Date()) {
  const members = await prisma.cohortMember.findMany({
    where: {
      userId,
      status: "ACTIVE",
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      student: { status: "ACTIVE" },
      cohort: {
        deletedAt: null,
        status: { notIn: ["CANCELLED", "ARCHIVED"] },
      },
    },
    select: {
      cohortId: true,
      status: true,
      expiresAt: true,
      joinedAt: true,
      cohort: {
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          startsAt: true,
          endsAt: true,
          completionPolicy: true,
          centre: true,
        },
      },
    },
    orderBy: { joinedAt: "desc" },
  });

  return members.map((m) => ({
    cohortId: m.cohortId,
    membershipStatus: m.status,
    expiresAt: m.expiresAt,
    joinedAt: m.joinedAt,
    cohort: m.cohort,
  }));
}

export { evaluateMembership };
