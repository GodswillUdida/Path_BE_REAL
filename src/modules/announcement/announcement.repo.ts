/**
 * announcement.repo.ts -- Prisma reads/writes for announcements.
 */

import { randomBytes } from "crypto";
import type { PrismaClient, Prisma, AnnouncementStatus } from "@prisma/client";
import { hasActiveAccess } from "@/modules/enrollment/enrollment.access";
import {
  announcementDetailSelect,
  announcementListSelect,
} from "./announcement.select";

type Db = PrismaClient | Prisma.TransactionClient;

export const RECIPIENT_PAGE = 200;
export const LEASE_MS = 2 * 60_000;

export function newLeaseToken(): string {
  return randomBytes(16).toString("hex");
}

export async function createAnnouncement(
  db: Db,
  data: {
    title: string;
    body: string;
    audience: "ALL_STUDENTS" | "TARGETED";
    status: AnnouncementStatus;
    sendEmail: boolean;
    isPinned: boolean;
    scheduledFor: Date | null;
    publishedAt: Date | null;
    createdById: string;
    targets: Array<{ cohortId?: string; courseId?: string }>;
  },
) {
  return db.announcement.create({
    data: {
      title: data.title,
      body: data.body,
      audience: data.audience,
      status: data.status,
      sendEmail: data.sendEmail,
      isPinned: data.isPinned,
      scheduledFor: data.scheduledFor,
      publishedAt: data.publishedAt,
      createdById: data.createdById,
      targets: {
        create: data.targets.map((t) => ({
          cohortId: t.cohortId ?? null,
          courseId: t.courseId ?? null,
        })),
      },
    },
    select: announcementDetailSelect,
  });
}

export async function updateAnnouncement(
  db: Db,
  id: string,
  data: Prisma.AnnouncementUpdateInput,
) {
  return db.announcement.update({
    where: { id },
    data,
    select: announcementDetailSelect,
  });
}

export async function findById(db: Db, id: string) {
  return db.announcement.findFirst({
    where: { id, deletedAt: null },
    select: {
      ...announcementDetailSelect,
      publishLeaseToken: true,
      publishLeaseExpiresAt: true,
    },
  });
}

export async function claimPublishLease(
  db: Db,
  id: string,
  leaseMs: number = LEASE_MS,
): Promise<{ token: string } | null> {
  const token = newLeaseToken();
  const expiresAt = new Date(Date.now() + leaseMs);
  const result = await db.announcement.updateMany({
    where: {
      id,
      deletedAt: null,
      status: { in: ["DRAFT", "SCHEDULED", "FAILED"] },
    },
    data: {
      status: "PUBLISHING",
      lastError: null,
      publishLeaseToken: token,
      publishLeaseExpiresAt: expiresAt,
    },
  });
  if (result.count !== 1) return null;
  return { token };
}

export async function reclaimExpiredPublishLease(
  db: Db,
  id: string,
  leaseMs: number = LEASE_MS,
): Promise<{ token: string } | null> {
  const token = newLeaseToken();
  const now = new Date();
  const expiresAt = new Date(Date.now() + leaseMs);
  const result = await db.announcement.updateMany({
    where: {
      id,
      deletedAt: null,
      status: "PUBLISHING",
      OR: [
        { publishLeaseExpiresAt: null },
        { publishLeaseExpiresAt: { lt: now } },
      ],
    },
    data: {
      publishLeaseToken: token,
      publishLeaseExpiresAt: expiresAt,
      lastError: null,
    },
  });
  if (result.count !== 1) return null;
  return { token };
}

export async function extendPublishLease(
  db: Db,
  id: string,
  token: string,
  leaseMs: number = LEASE_MS,
): Promise<boolean> {
  const expiresAt = new Date(Date.now() + leaseMs);
  const result = await db.announcement.updateMany({
    where: {
      id,
      status: "PUBLISHING",
      publishLeaseToken: token,
      deletedAt: null,
    },
    data: { publishLeaseExpiresAt: expiresAt },
  });
  return result.count === 1;
}

export async function finalizePublished(
  db: Db,
  id: string,
  token: string,
  recipientCount: number,
) {
  const result = await db.announcement.updateMany({
    where: {
      id,
      status: "PUBLISHING",
      publishLeaseToken: token,
      deletedAt: null,
    },
    data: {
      status: "PUBLISHED",
      publishedAt: new Date(),
      recipientCount,
      lastError: null,
      scheduledFor: null,
      publishLeaseToken: null,
      publishLeaseExpiresAt: null,
    },
  });
  if (result.count !== 1) return null;
  return findById(db, id);
}

export async function failPublishWithLease(
  db: Db,
  id: string,
  token: string,
  message: string,
) {
  await db.announcement.updateMany({
    where: {
      id,
      status: "PUBLISHING",
      publishLeaseToken: token,
      deletedAt: null,
    },
    data: {
      status: "FAILED",
      lastError: message.slice(0, 500),
      publishLeaseToken: null,
      publishLeaseExpiresAt: null,
    },
  });
}

export async function setStatus(
  db: Db,
  id: string,
  status: AnnouncementStatus,
  extra?: {
    publishedAt?: Date | null;
    scheduledFor?: Date | null;
    recipientCount?: number | null;
    lastError?: string | null;
  },
) {
  return db.announcement.update({
    where: { id },
    data: {
      status,
      ...(extra?.publishedAt !== undefined ? { publishedAt: extra.publishedAt } : {}),
      ...(extra?.scheduledFor !== undefined ? { scheduledFor: extra.scheduledFor } : {}),
      ...(extra?.recipientCount !== undefined ? { recipientCount: extra.recipientCount } : {}),
      ...(extra?.lastError !== undefined ? { lastError: extra.lastError } : {}),
      ...(status !== "PUBLISHING"
        ? { publishLeaseToken: null, publishLeaseExpiresAt: null }
        : {}),
    },
    select: announcementDetailSelect,
  });
}

export async function softDelete(db: Db, id: string) {
  return db.announcement.update({
    where: { id },
    data: {
      deletedAt: new Date(),
      status: "CANCELLED",
      publishLeaseToken: null,
      publishLeaseExpiresAt: null,
    },
    select: announcementDetailSelect,
  });
}

export async function listCohortTargetIds(db: Db, announcementId: string) {
  const rows = await db.announcementTarget.findMany({
    where: { announcementId, cohortId: { not: null } },
    select: { cohortId: true },
  });
  return rows.map((r) => r.cohortId!).filter(Boolean);
}

export async function listCourseTargetIds(db: Db, announcementId: string) {
  const rows = await db.announcementTarget.findMany({
    where: { announcementId, courseId: { not: null } },
    select: { courseId: true },
  });
  return rows.map((r) => r.courseId!).filter(Boolean);
}

export async function* iterateRecipientUserIds(
  db: Db,
  announcement: { id: string; audience: string },
  now: Date = new Date(),
): AsyncGenerator<string[], void, unknown> {
  if (announcement.audience === "ALL_STUDENTS") {
    let cursor: string | undefined;
    for (;;) {
      const page = await db.studentProfile.findMany({
        where: {
          status: "ACTIVE",
          ...(cursor ? { userId: { gt: cursor } } : {}),
        },
        select: { userId: true },
        orderBy: { userId: "asc" },
        take: RECIPIENT_PAGE,
      });
      if (page.length === 0) return;
      yield page.map((p) => p.userId);
      cursor = page[page.length - 1]!.userId;
      if (page.length < RECIPIENT_PAGE) return;
    }
  }

  const [cohortIds, courseIds] = await Promise.all([
    listCohortTargetIds(db, announcement.id),
    listCourseTargetIds(db, announcement.id),
  ]);

  const seen = new Set<string>();

  if (cohortIds.length > 0) {
    let cursor: string | undefined;
    for (;;) {
      const page = await db.cohortMember.findMany({
        where: {
          cohortId: { in: cohortIds },
          status: "ACTIVE",
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          student: { status: "ACTIVE" },
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        select: { id: true, userId: true },
        orderBy: { id: "asc" },
        take: RECIPIENT_PAGE,
      });
      if (page.length === 0) break;
      const batch: string[] = [];
      for (const m of page) {
        if (!seen.has(m.userId)) {
          seen.add(m.userId);
          batch.push(m.userId);
        }
      }
      if (batch.length) yield batch;
      cursor = page[page.length - 1]!.id;
      if (page.length < RECIPIENT_PAGE) break;
    }
  }

  if (courseIds.length > 0) {
    let cursor: string | undefined;
    for (;;) {
      const page = await db.enrollment.findMany({
        where: {
          courseId: { in: courseIds },
          status: "ACTIVE",
          user: { studentProfile: { status: "ACTIVE" } },
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        select: {
          id: true,
          userId: true,
          status: true,
          startedAt: true,
          expiresAt: true,
        },
        orderBy: { id: "asc" },
        take: RECIPIENT_PAGE,
      });
      if (page.length === 0) break;
      const batch: string[] = [];
      for (const e of page) {
        if (hasActiveAccess(e, now) && !seen.has(e.userId)) {
          seen.add(e.userId);
          batch.push(e.userId);
        }
      }
      if (batch.length) yield batch;
      cursor = page[page.length - 1]!.id;
      if (page.length < RECIPIENT_PAGE) break;
    }
  }
}

export async function resolveRecipientUserIds(
  db: Db,
  announcement: { id: string; audience: string },
  now: Date = new Date(),
): Promise<string[]> {
  const all: string[] = [];
  for await (const page of iterateRecipientUserIds(db, announcement, now)) {
    all.push(...page);
  }
  return all;
}

export async function userHasActiveCourseAccess(
  db: Db,
  userId: string,
  courseIds: string[],
  now: Date = new Date(),
): Promise<boolean> {
  if (courseIds.length === 0) return false;
  const enrollments = await db.enrollment.findMany({
    where: { userId, courseId: { in: courseIds }, status: "ACTIVE" },
    select: { status: true, startedAt: true, expiresAt: true },
  });
  return enrollments.some((e) => hasActiveAccess(e, now));
}

export async function listAssignedCohortIds(db: Db, instructorUserId: string) {
  const rows = await db.cohortInstructor.findMany({
    where: { userId: instructorUserId },
    select: { cohortId: true },
  });
  return rows.map((r) => r.cohortId);
}

export async function listAdmin(
  db: Db,
  opts: {
    skip: number;
    take: number;
    status?: AnnouncementStatus;
    cohortId?: string;
    restrictToCohortIds?: string[];
    restrictToCourseIds?: string[];
    instructorScoped?: boolean;
    pinnedOnly?: boolean;
  },
) {
  const and: Prisma.AnnouncementWhereInput[] = [{ deletedAt: null }];
  if (opts.status) and.push({ status: opts.status });
  if (opts.pinnedOnly) and.push({ isPinned: true });
  if (opts.cohortId) {
    and.push({ targets: { some: { cohortId: opts.cohortId } } });
  }
  if (opts.instructorScoped) {
    const assignmentTargets: Prisma.AnnouncementWhereInput[] = [];
    if (opts.restrictToCohortIds?.length) {
      assignmentTargets.push({ targets: { some: { cohortId: { in: opts.restrictToCohortIds } } } });
    }
    if (opts.restrictToCourseIds?.length) {
      assignmentTargets.push({ targets: { some: { courseId: { in: opts.restrictToCourseIds } } } });
    }
    if (assignmentTargets.length === 0) return { rows: [], total: 0 };
    and.push({ OR: assignmentTargets });
  }
  const where: Prisma.AnnouncementWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    db.announcement.findMany({
      where,
      orderBy: [
        { isPinned: "desc" },
        { publishedAt: "desc" },
        { createdAt: "desc" },
      ],
      skip: opts.skip,
      take: opts.take,
      select: announcementListSelect,
    }),
    db.announcement.count({ where }),
  ]);
  return { rows, total };
}

export async function listForCohortMember(
  db: Db,
  cohortId: string,
  opts: { skip: number; take: number },
) {
  const where: Prisma.AnnouncementWhereInput = {
    deletedAt: null,
    status: "PUBLISHED",
    OR: [{ audience: "ALL_STUDENTS" }, { targets: { some: { cohortId } } }],
  };
  const [rows, total] = await Promise.all([
    db.announcement.findMany({
      where,
      orderBy: [{ isPinned: "desc" }, { publishedAt: "desc" }],
      skip: opts.skip,
      take: opts.take,
      select: announcementListSelect,
    }),
    db.announcement.count({ where }),
  ]);
  return { rows, total };
}

export async function listForStudent(
  db: Db,
  opts: {
    userId: string;
    cohortIds: string[];
    courseIds: string[];
    hasActiveProfile: boolean;
    skip: number;
    take: number;
  },
) {
  const or: Prisma.AnnouncementWhereInput[] = [];
  if (opts.hasActiveProfile) or.push({ audience: "ALL_STUDENTS" });
  if (opts.cohortIds.length > 0) {
    or.push({ targets: { some: { cohortId: { in: opts.cohortIds } } } });
  }
  if (opts.courseIds.length > 0) {
    or.push({ targets: { some: { courseId: { in: opts.courseIds } } } });
  }
  if (or.length === 0) return { rows: [], total: 0 };
  const where: Prisma.AnnouncementWhereInput = {
    deletedAt: null,
    status: "PUBLISHED",
    OR: or,
  };
  const [rows, total] = await Promise.all([
    db.announcement.findMany({
      where,
      orderBy: [{ isPinned: "desc" }, { publishedAt: "desc" }],
      skip: opts.skip,
      take: opts.take,
      select: announcementListSelect,
    }),
    db.announcement.count({ where }),
  ]);
  return { rows, total };
}

export async function listActiveMembershipCohortIds(
  db: Db,
  userId: string,
  now = new Date(),
) {
  const rows = await db.cohortMember.findMany({
    where: {
      userId,
      status: "ACTIVE",
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      student: { status: "ACTIVE" },
    },
    select: { cohortId: true },
  });
  return rows.map((r) => r.cohortId);
}

export async function listActiveEnrollmentCourseIds(
  db: Db,
  userId: string,
  now = new Date(),
) {
  const rows = await db.enrollment.findMany({
    where: { userId, status: "ACTIVE" },
    select: { courseId: true, status: true, startedAt: true, expiresAt: true },
  });
  return rows.filter((e) => hasActiveAccess(e, now)).map((e) => e.courseId);
}

export async function listExpiredPublishingIds(db: Db, take = 50) {
  const now = new Date();
  return db.announcement.findMany({
    where: {
      deletedAt: null,
      status: "PUBLISHING",
      OR: [
        { publishLeaseExpiresAt: null },
        { publishLeaseExpiresAt: { lt: now } },
      ],
    },
    select: { id: true },
    orderBy: { updatedAt: "asc" },
    take,
  });
}


/** Returns only course targets the instructor is assigned to directly or through an assigned cohort. */
export async function listAssignedCourseIds(db: Db, instructorUserId: string, courseIds?: string[]): Promise<string[]> {
  if (courseIds && courseIds.length === 0) return [];
  const rows = await db.course.findMany({
    where: {
      ...(courseIds ? { id: { in: courseIds } } : {}),
      deletedAt: null,
      OR: [
        { instructorId: instructorUserId },
        { cohortCourses: { some: { cohort: { deletedAt: null, instructors: { some: { userId: instructorUserId } } } } } },
      ],
    },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}
