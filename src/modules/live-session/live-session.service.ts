/**
 * live-session.service.ts
 * Authorization, join-secret protection, lifecycle.
 */

import prisma from "@/lib/prisma";
import { forbidden, notFound } from "@/utils/errors";
import {
  requireCohortManage,
  requireCommunityAccess,
} from "@/modules/community/community.access";
import { canAccessLiveSession } from "@/modules/access/access.policy";
import * as repo from "./live-session.repo";
import * as commands from "./live-session.commands";
import type {
  CreateLiveSessionInput,
  UpdateLiveSessionInput,
  ListLiveSessionsQuery,
} from "./live-session.schema";
import type { LiveSessionStatus } from "@prisma/client";

type Actor = { id: string; role: string };

function isStaff(role: string) {
  return role === "admin" || role === "superadmin";
}

async function assertCanManageAllCohorts(actor: Actor, cohortIds: string[]) {
  if (isStaff(actor.role)) return;
  for (const id of cohortIds) {
    await requireCohortManage(prisma, actor, id);
  }
}

export async function createLiveSessionService(
  actor: Actor,
  input: CreateLiveSessionInput,
 ) {
  await assertCanManageAllCohorts(actor, input.cohortIds);
  if (actor.role === "instructor") {
    if (input.hostId && input.hostId !== actor.id) {
      throw forbidden("Instructors can only host sessions under their own account");
    }
    if (input.meetingAccountId) {
      throw forbidden("Meeting account assignment is managed by administrators");
    }
    if (input.listedPublicly) {
      throw forbidden("Only administrators can publish sessions to public discovery");
    }
    if (input.courseId) {
      const linkedCohortIds = await repo.listCohortIdsForCourse(prisma, input.courseId, input.cohortIds);
      if (linkedCohortIds.length !== new Set(input.cohortIds).size) {
        throw forbidden("The selected course must be assigned to every selected cohort");
      }
    }
  }
  const session = await commands.createLiveSessionCommand(actor, input);
  try {
    await commands.notifySessionScheduled(session.id, session.title);
  } catch {
    // best-effort
  }
  return session;
}

export async function updateLiveSessionService(
  actor: Actor,
  id: string,
  input: UpdateLiveSessionInput,
) {
  const existing = await repo.findById(prisma, id);
  if (!existing) throw notFound("Live session not found");
  const cohortIds = existing.cohorts.map((c) => c.cohortId);
  await assertCanManageAllCohorts(actor, cohortIds);
  if (actor.role === "instructor") {
    if (input.hostId !== undefined && input.hostId !== actor.id) {
      throw forbidden("Instructors cannot reassign session hosts");
    }
    if (input.meetingAccountId !== undefined) {
      throw forbidden("Meeting account assignment is managed by administrators");
    }
    if (input.listedPublicly === true) {
      throw forbidden("Only administrators can publish sessions to public discovery");
    }
  }
  return commands.updateLiveSessionCommand(actor, id, input);
}

export async function transitionLiveSessionService(
  actor: Actor,
  id: string,
  status: LiveSessionStatus,
  reason?: string,
) {
  const existing = await repo.findById(prisma, id);
  if (!existing) throw notFound("Live session not found");
  const cohortIds = existing.cohorts.map((c) => c.cohortId);
  await assertCanManageAllCohorts(actor, cohortIds);
  return commands.transitionLiveSessionCommand(actor, id, status, reason);
}

export async function getLiveSessionService(actor: Actor, id: string) {
  const existing = await repo.findById(prisma, id, false);
  if (!existing) throw notFound("Live session not found");

  if (isStaff(actor.role)) {
    return repo.findById(prisma, id, true);
  }

  if (existing.hostId === actor.id) {
    return repo.findById(prisma, id, true);
  }

  for (const c of existing.cohorts) {
    try {
      await requireCommunityAccess(prisma, actor, c.cohortId, "READ");
      return existing;
    } catch {
      // next
    }
  }

  for (const c of existing.cohorts) {
    try {
      await requireCohortManage(prisma, actor, c.cohortId);
      return repo.findById(prisma, id, true);
    } catch {
      // next
    }
  }

  throw forbidden("You do not have access to this live session");
}

export async function getJoinDetailsService(actor: Actor, id: string) {
  const ok = await canAccessLiveSession(prisma, actor.id, id, "JOIN");
  if (!ok) {
    if (!isStaff(actor.role)) {
      const existing = await repo.findById(prisma, id, false);
      if (!existing) throw notFound("Live session not found");
      if (existing.hostId !== actor.id) {
        let instructorOk = false;
        for (const c of existing.cohorts) {
          try {
            await requireCohortManage(prisma, actor, c.cohortId);
            instructorOk = true;
            break;
          } catch {
            // continue
          }
        }
        if (!instructorOk) {
          throw forbidden("You do not have access to join this session");
        }
      }
    }
  }

  const session = await repo.findById(prisma, id, true);
  if (!session) throw notFound("Live session not found");
  if (session.status === "CANCELLED") {
    throw forbidden("This session has been cancelled");
  }
  return {
    id: session.id,
    title: session.title,
    startsAt: session.startsAt,
    endsAt: session.endsAt,
    provider: session.provider,
    status: session.status,
    joinUrl: session.joinUrl,
    passcode: session.passcode,
    fallbackJoinUrl: session.fallbackJoinUrl,
    roomName: session.roomName,
  };
}

export async function listLiveSessionsService(
  actor: Actor,
  query: ListLiveSessionsQuery,
) {
  let instructorCohortIds: string[] | undefined;

  if (query.cohortId) {
    if (!isStaff(actor.role)) {
      try {
        await requireCommunityAccess(prisma, actor, query.cohortId, "READ");
      } catch {
        await requireCohortManage(prisma, actor, query.cohortId);
      }
    }
  } else if (actor.role === "instructor") {
    instructorCohortIds = await repo.listInstructorCohortIds(prisma, actor.id);
    if (instructorCohortIds.length === 0) {
      return {
        data: [],
        meta: {
          page: query.page,
          limit: query.limit,
          total: 0,
          totalPages: 0,
        },
      };
    }
  } else if (!isStaff(actor.role)) {
    throw forbidden("cohortId is required for non-staff listing");
  }

  const skip = (query.page - 1) * query.limit;
  const { rows, total } = await repo.listSessions(prisma, {
    skip,
    take: query.limit,
    status: query.status,
    cohortId: query.cohortId,
    cohortIds: instructorCohortIds,
    upcomingOnly: query.upcomingOnly,
  });
  return {
    data: rows,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit) || 1,
    },
  };
}
