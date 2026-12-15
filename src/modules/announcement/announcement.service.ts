/**
 * announcement.service.ts — authorization + orchestration.
 */

import prisma from "@/lib/prisma";
import { forbidden, notFound } from "@/utils/errors";
import {
  requireCohortManage,
  requireCommunityAccess,
} from "@/modules/community/community.access";
import * as repo from "./announcement.repo";
import * as commands from "./announcement.commands";
import type {
  CreateAnnouncementInput,
  UpdateAnnouncementInput,
  ListAnnouncementsQuery,
} from "./announcement.schema";

type Actor = { id: string; role: string };

function isStaff(role: string) {
  return role === "admin" || role === "superadmin";
}

async function assertCanManageTargets(
  actor: Actor,
  cohortIds: string[],
  courseIds: string[] = [],
): Promise<void> {
  if (isStaff(actor.role)) return;
  if (cohortIds.length === 0 && courseIds.length === 0) {
    throw forbidden("Only admin can create or manage non-targeted announcements");
  }
  for (const cohortId of cohortIds) {
    await requireCohortManage(prisma, actor, cohortId);
  }
  if (courseIds.length > 0) {
    const assignedCourseIds = await repo.listAssignedCourseIds(prisma, actor.id, courseIds);
    if (assignedCourseIds.length !== new Set(courseIds).size) {
      throw forbidden("You can only target courses assigned to you or your assigned cohorts");
    }
  }
}

async function assertCanManageExisting(actor: Actor, id: string) {
  const existing = await repo.findById(prisma, id);
  if (!existing) throw notFound("Announcement not found");
  const cohortIds = existing.targets
    .map((t) => t.cohortId)
    .filter((x): x is string => !!x);
  const courseIds = existing.targets
    .map((t) => t.courseId)
    .filter((x): x is string => !!x);
  await assertCanManageTargets(actor, cohortIds, courseIds);
  return existing;
}

export async function createAnnouncementService(
  actor: Actor,
  input: CreateAnnouncementInput,
) {
  if (!isStaff(actor.role) && input.audience === "ALL_STUDENTS") {
    throw forbidden("Instructors can only publish targeted announcements");
  }
  await assertCanManageTargets(actor, input.cohortIds ?? [], input.courseIds ?? []);
  return commands.createAnnouncementCommand(actor, input);
}

export async function updateAnnouncementService(
  actor: Actor,
  id: string,
  input: UpdateAnnouncementInput,
) {
  await assertCanManageExisting(actor, id);
  return commands.updateAnnouncementCommand(actor, id, input);
}

export async function publishAnnouncementService(actor: Actor, id: string) {
  await assertCanManageExisting(actor, id);
  return commands.publishAnnouncementCommand(actor, id);
}

export async function unpublishAnnouncementService(actor: Actor, id: string) {
  await assertCanManageExisting(actor, id);
  return commands.unpublishAnnouncementCommand(actor, id);
}

export async function archiveAnnouncementService(actor: Actor, id: string) {
  await assertCanManageExisting(actor, id);
  return commands.archiveAnnouncementCommand(actor, id);
}

export async function deleteAnnouncementService(actor: Actor, id: string) {
  await assertCanManageExisting(actor, id);
  return commands.deleteAnnouncementCommand(actor, id);
}

export async function getAnnouncementService(
  actor: Actor,
  id: string,
  opts?: { expectedCohortId?: string },
) {
  const existing = await repo.findById(prisma, id);
  if (!existing) throw notFound("Announcement not found");

  if (opts?.expectedCohortId) {
    const targetsCohort =
      existing.audience === "ALL_STUDENTS" ||
      existing.targets.some((t) => t.cohortId === opts.expectedCohortId);
    if (!targetsCohort) throw notFound("Announcement not found");
    await requireCommunityAccess(prisma, actor, opts.expectedCohortId, "READ");
    if (existing.status !== "PUBLISHED") throw notFound("Announcement not found");
    return existing;
  }

  if (isStaff(actor.role)) return existing;

  const cohortIds = existing.targets
    .map((t) => t.cohortId)
    .filter((x): x is string => !!x);
  const courseIds = existing.targets
    .map((t) => t.courseId)
    .filter((x): x is string => !!x);
  if (actor.role === "instructor" && (cohortIds.length > 0 || courseIds.length > 0)) {
    await assertCanManageTargets(actor, cohortIds, courseIds);
    return existing;
  }

  if (existing.status !== "PUBLISHED") throw notFound("Announcement not found");

  if (existing.audience === "ALL_STUDENTS") {
    const profile = await prisma.studentProfile.findUnique({
      where: { userId: actor.id },
      select: { status: true },
    });
    if (profile?.status === "ACTIVE") return existing;
    throw notFound("Announcement not found");
  }

  for (const t of existing.targets) {
    if (t.cohortId) {
      try {
        await requireCommunityAccess(prisma, actor, t.cohortId, "READ");
        return existing;
      } catch {
        // try next
      }
    }
  }

  const courseIds = existing.targets
    .map((t) => t.courseId)
    .filter((x): x is string => !!x);
  if (courseIds.length > 0) {
    const ok = await repo.userHasActiveCourseAccess(prisma, actor.id, courseIds);
    if (ok) return existing;
  }

  throw notFound("Announcement not found");
}

export async function listAnnouncementsAdminService(
  actor: Actor,
  query: ListAnnouncementsQuery,
) {
  if (!isStaff(actor.role) && actor.role !== "instructor") {
    throw forbidden("Staff only");
  }

  const skip = (query.page - 1) * query.limit;

  if (isStaff(actor.role)) {
    const { rows, total } = await repo.listAdmin(prisma, {
      skip,
      take: query.limit,
      status: query.status,
      cohortId: query.cohortId,
      pinnedOnly: query.pinnedOnly,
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

  const [assignedCohortIds, assignedCourseIds] = await Promise.all([
    repo.listAssignedCohortIds(prisma, actor.id),
    repo.listAssignedCourseIds(prisma, actor.id, (await prisma.course.findMany({
      where: { deletedAt: null, OR: [
        { instructorId: actor.id },
        { cohortCourses: { some: { cohort: { deletedAt: null, instructors: { some: { userId: actor.id } } } } } },
      ] },
      select: { id: true },
    })).map((course) => course.id)),
  ]);
  if (query.cohortId) {
    if (!assignedCohortIds.includes(query.cohortId)) {
      throw forbidden("You are not assigned to this cohort");
    }
    await requireCohortManage(prisma, actor, query.cohortId);
  }

  const restrictToCohortIds = query.cohortId ? [query.cohortId] : assignedCohortIds;
  const { rows, total } = await repo.listAdmin(prisma, {
    skip,
    take: query.limit,
    status: query.status,
    cohortId: query.cohortId,
    restrictToCohortIds,
    restrictToCourseIds: assignedCourseIds,
    instructorScoped: true,
    pinnedOnly: query.pinnedOnly,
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

export async function listCohortAnnouncementsService(
  actor: Actor,
  cohortId: string,
  page: number,
  limit: number,
) {
  await requireCommunityAccess(prisma, actor, cohortId, "READ");
  const skip = (page - 1) * limit;
  const { rows, total } = await repo.listForCohortMember(prisma, cohortId, {
    skip,
    take: limit,
  });
  return {
    data: rows,
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}

export async function listMyAnnouncementsService(
  actor: Actor,
  page: number,
  limit: number,
) {
  const profile = await prisma.studentProfile.findUnique({
    where: { userId: actor.id },
    select: { status: true },
  });
  const hasActiveProfile = profile?.status === "ACTIVE";

  const [cohortIds, courseIds] = await Promise.all([
    repo.listActiveMembershipCohortIds(prisma, actor.id),
    repo.listActiveEnrollmentCourseIds(prisma, actor.id),
  ]);

  const skip = (page - 1) * limit;
  const { rows, total } = await repo.listForStudent(prisma, {
    userId: actor.id,
    cohortIds,
    courseIds,
    hasActiveProfile,
    skip,
    take: limit,
  });

  return {
    data: rows,
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}
