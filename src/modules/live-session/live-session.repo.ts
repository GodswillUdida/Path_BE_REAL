import type { PrismaClient, Prisma, LiveSessionStatus } from "@prisma/client";
import {
  liveSessionDetailSelect,
  liveSessionListSelect,
  liveSessionJoinSelect,
} from "./live-session.select";

type Db = PrismaClient | Prisma.TransactionClient;

export async function createSession(
  db: Db,
  data: {
    title: string;
    description: string | null;
    startsAt: Date;
    endsAt: Date;
    provider: string;
    joinUrl: string | null;
    passcode: string | null;
    fallbackJoinUrl: string | null;
    roomName: string | null;
    meetingAccountId: string | null;
    hostId: string | null;
    courseId: string | null;
    listedPublicly: boolean;
    cohortIds: string[];
  },
) {
  return db.liveSession.create({
    data: {
      title: data.title,
      description: data.description,
      startsAt: data.startsAt,
      endsAt: data.endsAt,
      provider: data.provider as any,
      joinUrl: data.joinUrl,
      passcode: data.passcode,
      fallbackJoinUrl: data.fallbackJoinUrl,
      roomName: data.roomName,
      meetingAccountId: data.meetingAccountId,
      hostId: data.hostId,
      courseId: data.courseId,
      listedPublicly: data.listedPublicly,
      status: "SCHEDULED",
      cohorts: {
        create: data.cohortIds.map((cohortId) => ({ cohortId })),
      },
    },
    select: liveSessionDetailSelect,
  });
}

type LiveSessionList = Prisma.LiveSessionGetPayload<{
  select: typeof liveSessionListSelect;
}>;

type LiveSessionJoin = Prisma.LiveSessionGetPayload<{
  select: typeof liveSessionJoinSelect;
}>;

export function findById(
  db: Db,
  id: string,
  withSecrets: true,
): Promise<LiveSessionJoin | null>;
export function findById(
  db: Db,
  id: string,
  withSecrets?: false,
): Promise<LiveSessionList | null>;
export async function findById(
  db: Db,
  id: string,
  withSecrets = false,
): Promise<LiveSessionJoin | LiveSessionList | null> {
  if (withSecrets) {
    return db.liveSession.findUnique({
      where: { id },
      select: liveSessionJoinSelect,
    });
  }

  return db.liveSession.findUnique({
    where: { id },
    select: liveSessionListSelect,
  });
}

export async function updateSession(
  db: Db,
  id: string,
  data: Prisma.LiveSessionUpdateInput,
) {
  return db.liveSession.update({
    where: { id },
    data,
    select: liveSessionDetailSelect,
  });
}

export async function setStatus(
  db: Db,
  id: string,
  status: LiveSessionStatus,
  extra?: { cancelledReason?: string | null },
) {
  return db.liveSession.update({
    where: { id },
    data: {
      status,
      ...(extra?.cancelledReason !== undefined
        ? { cancelledReason: extra.cancelledReason }
        : {}),
    },
    select: liveSessionDetailSelect,
  });
}

export async function listSessions(
  db: Db,
  opts: {
    skip: number;
    take: number;
    status?: LiveSessionStatus;
    cohortId?: string;
    cohortIds?: string[];
    upcomingOnly?: boolean;
    now?: Date;
  },
) {
  const now = opts.now ?? new Date();
  const where: Prisma.LiveSessionWhereInput = {
    ...(opts.status ? { status: opts.status } : {}),
    ...(opts.cohortId
      ? { cohorts: { some: { cohortId: opts.cohortId } } }
      : opts.cohortIds
        ? { cohorts: { some: { cohortId: { in: opts.cohortIds } } } }
        : {}),
    ...(opts.upcomingOnly
      ? { startsAt: { gte: now }, status: { in: ["SCHEDULED", "LIVE"] } }
      : {}),
  };

  const [rows, total] = await Promise.all([
    db.liveSession.findMany({
      where,
      orderBy: { startsAt: "asc" },
      skip: opts.skip,
      take: opts.take,
      select: liveSessionListSelect,
    }),
    db.liveSession.count({ where }),
  ]);
  return { rows, total };
}

export async function listCohortIdsForSession(
  db: Db,
  sessionId: string,
): Promise<string[]> {
  const rows = await db.liveSessionCohort.findMany({
    where: { sessionId },
    select: { cohortId: true },
  });
  return rows.map((r) => r.cohortId);
}


/** Assigned cohort scope for instructor live-session listings. */
export async function listInstructorCohortIds(db: Db, userId: string): Promise<string[]> {
  const rows = await db.cohortInstructor.findMany({
    where: { userId, cohort: { deletedAt: null } },
    select: { cohortId: true },
  });
  return rows.map((row) => row.cohortId);
}

/** Cohort IDs in which a course is actually scheduled for delivery. */
export async function listCohortIdsForCourse(db: Db, courseId: string, cohortIds: string[]): Promise<string[]> {
  const rows = await db.cohortCourse.findMany({
    where: { courseId, cohortId: { in: cohortIds } },
    select: { cohortId: true },
  });
  return rows.map((row) => row.cohortId);
}
