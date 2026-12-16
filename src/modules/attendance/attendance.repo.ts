import type { PrismaClient, Prisma } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

export async function findSessionForAttendance(db: Db, sessionId: string) {
  return db.liveSession.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      title: true,
      startsAt: true,
      endsAt: true,
      status: true,
      deliveryMode: true,
      attendanceEnabled: true,
      qrAttendanceEnabled: true,
      hostId: true,
      cohorts: { select: { cohortId: true } },
    },
  });
}

export async function listEligibleRosterUserIds(
  db: Db,
  cohortIds: string[],
  now: Date = new Date(),
): Promise<Array<{ userId: string; cohortId: string }>> {
  if (cohortIds.length === 0) return [];
  const members = await db.cohortMember.findMany({
    where: {
      cohortId: { in: cohortIds },
      status: "ACTIVE",
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      student: { status: "ACTIVE" },
    },
    select: { userId: true, cohortId: true },
  });
  const map = new Map<string, string>();
  for (const m of members) {
    if (!map.has(m.userId)) map.set(m.userId, m.cohortId);
  }
  return Array.from(map.entries()).map(([userId, cohortId]) => ({
    userId,
    cohortId,
  }));
}

export async function upsertAttendanceRow(
  db: Db,
  data: {
    sessionId: string;
    userId: string;
    cohortId?: string | null;
    outcome?: string;
    state?: string;
    attendedSeconds?: number;
    requiredSeconds?: number | null;
    firstCheckInAt?: Date | null;
    lastCheckOutAt?: Date | null;
    lateBySeconds?: number | null;
    leftEarlySeconds?: number | null;
    evidenceSource?: string | null;
    calculationMeta?: Prisma.InputJsonValue;
  },
) {
  return db.liveSessionAttendance.upsert({
    where: {
      sessionId_userId: { sessionId: data.sessionId, userId: data.userId },
    },
    create: {
      sessionId: data.sessionId,
      userId: data.userId,
      cohortId: data.cohortId ?? null,
      outcome: (data.outcome as any) ?? "UNVERIFIED",
      state: (data.state as any) ?? "PROVISIONAL",
      attendedSeconds: data.attendedSeconds ?? 0,
      requiredSeconds: data.requiredSeconds ?? null,
      firstCheckInAt: data.firstCheckInAt ?? null,
      lastCheckOutAt: data.lastCheckOutAt ?? null,
      lateBySeconds: data.lateBySeconds ?? null,
      leftEarlySeconds: data.leftEarlySeconds ?? null,
      evidenceSource: (data.evidenceSource as any) ?? null,
      calculationMeta: data.calculationMeta,
    },
    update: {
      ...(data.cohortId !== undefined ? { cohortId: data.cohortId } : {}),
      ...(data.outcome !== undefined ? { outcome: data.outcome as any } : {}),
      ...(data.state !== undefined ? { state: data.state as any } : {}),
      ...(data.attendedSeconds !== undefined
        ? { attendedSeconds: data.attendedSeconds }
        : {}),
      ...(data.requiredSeconds !== undefined
        ? { requiredSeconds: data.requiredSeconds }
        : {}),
      ...(data.firstCheckInAt !== undefined
        ? { firstCheckInAt: data.firstCheckInAt }
        : {}),
      ...(data.lastCheckOutAt !== undefined
        ? { lastCheckOutAt: data.lastCheckOutAt }
        : {}),
      ...(data.lateBySeconds !== undefined
        ? { lateBySeconds: data.lateBySeconds }
        : {}),
      ...(data.leftEarlySeconds !== undefined
        ? { leftEarlySeconds: data.leftEarlySeconds }
        : {}),
      ...(data.evidenceSource !== undefined
        ? { evidenceSource: data.evidenceSource as any }
        : {}),
      ...(data.calculationMeta !== undefined
        ? { calculationMeta: data.calculationMeta }
        : {}),
    },
  });
}

export async function findAttendance(db: Db, sessionId: string, userId: string) {
  return db.liveSessionAttendance.findUnique({
    where: { sessionId_userId: { sessionId, userId } },
  });
}

export async function findAttendanceById(db: Db, id: string) {
  return db.liveSessionAttendance.findUnique({
    where: { id },
    include: {
      session: {
        select: {
          id: true,
          title: true,
          startsAt: true,
          endsAt: true,
          status: true,
          cohorts: { select: { cohortId: true } },
        },
      },
    },
  });
}

export async function listSessionAttendance(db: Db, sessionId: string) {
  return db.liveSessionAttendance.findMany({
    where: { sessionId },
    orderBy: { userId: "asc" },
    include: {
      user: { select: { id: true, name: true, email: true, profileImage: true } },
    },
  });
}

export async function listUserAttendance(
  db: Db,
  userId: string,
  opts: { skip: number; take: number },
) {
  const where = { userId };
  const [rows, total] = await Promise.all([
    db.liveSessionAttendance.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: opts.skip,
      take: opts.take,
      include: {
        session: {
          select: {
            id: true,
            title: true,
            startsAt: true,
            endsAt: true,
            status: true,
            deliveryMode: true,
          },
        },
      },
    }),
    db.liveSessionAttendance.count({ where }),
  ]);
  return { rows, total };
}

export async function createEvent(
  db: Db,
  data: {
    sessionId: string;
    attendanceId?: string | null;
    userId: string;
    type: string;
    source: string;
    occurredAt: Date;
    externalEventId?: string | null;
    meta?: Prisma.InputJsonValue;
    recordedById?: string | null;
  },
) {
  try {
    return await db.liveSessionAttendanceEvent.create({
      data: {
        sessionId: data.sessionId,
        attendanceId: data.attendanceId ?? null,
        userId: data.userId,
        type: data.type as any,
        source: data.source as any,
        occurredAt: data.occurredAt,
        externalEventId: data.externalEventId ?? null,
        meta: data.meta,
        recordedById: data.recordedById ?? null,
      },
    });
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === "P2002" && data.externalEventId) {
      return db.liveSessionAttendanceEvent.findFirst({
        where: {
          sessionId: data.sessionId,
          externalEventId: data.externalEventId,
        },
      });
    }
    throw err;
  }
}

export async function listIntervalEvents(
  db: Db,
  sessionId: string,
  userId: string,
) {
  return db.liveSessionAttendanceEvent.findMany({
    where: {
      sessionId,
      userId,
      type: {
        in: ["CHECK_IN", "CHECK_OUT", "PROVIDER_JOIN", "PROVIDER_LEAVE"],
      },
    },
    orderBy: { occurredAt: "asc" },
  });
}

export async function createToken(
  db: Db,
  data: {
    sessionId: string;
    tokenHash: string;
    purpose: string;
    expiresAt: Date;
    createdById?: string;
    maxUses?: number | null;
  },
) {
  return db.liveSessionAttendanceToken.create({
    data: {
      sessionId: data.sessionId,
      tokenHash: data.tokenHash,
      purpose: data.purpose,
      expiresAt: data.expiresAt,
      createdById: data.createdById,
      maxUses: data.maxUses ?? null,
    },
  });
}

export async function findValidToken(db: Db, tokenHash: string, now: Date) {
  return db.liveSessionAttendanceToken.findFirst({
    where: {
      tokenHash,
      revokedAt: null,
      expiresAt: { gt: now },
    },
  });
}

export async function incrementTokenUse(db: Db, id: string) {
  return db.liveSessionAttendanceToken.update({
    where: { id },
    data: { usedCount: { increment: 1 } },
  });
}

export async function writeAudit(
  db: Db,
  data: {
    attendanceId?: string | null;
    sessionId?: string | null;
    userId?: string | null;
    actorId: string;
    action: string;
    reason?: string;
    before?: Prisma.InputJsonValue;
    after?: Prisma.InputJsonValue;
  },
) {
  return db.attendanceAuditLog.create({
    data: {
      attendanceId: data.attendanceId ?? null,
      sessionId: data.sessionId ?? null,
      userId: data.userId ?? null,
      actorId: data.actorId,
      action: data.action,
      reason: data.reason,
      before: data.before,
      after: data.after,
    },
  });
}

export async function createExcuse(
  db: Db,
  data: {
    sessionId: string;
    userId: string;
    attendanceId?: string | null;
    timing: string;
    reasonCategory: string;
    explanation?: string | null;
    evidenceUrl?: string | null;
  },
) {
  return db.attendanceExcuseRequest.create({
    data: {
      sessionId: data.sessionId,
      userId: data.userId,
      attendanceId: data.attendanceId ?? null,
      timing: data.timing,
      reasonCategory: data.reasonCategory,
      explanation: data.explanation ?? null,
      evidenceUrl: data.evidenceUrl ?? null,
    },
  });
}

export async function findExcuse(db: Db, id: string) {
  return db.attendanceExcuseRequest.findUnique({ where: { id } });
}

export async function updateExcuse(
  db: Db,
  id: string,
  data: Prisma.AttendanceExcuseRequestUpdateInput,
) {
  return db.attendanceExcuseRequest.update({ where: { id }, data });
}

export async function createCorrection(
  db: Db,
  data: {
    attendanceId: string;
    userId: string;
    explanation: string;
    evidenceUrl?: string | null;
  },
) {
  return db.attendanceCorrectionRequest.create({
    data: {
      attendanceId: data.attendanceId,
      userId: data.userId,
      explanation: data.explanation,
      evidenceUrl: data.evidenceUrl ?? null,
    },
  });
}

export async function findCorrection(db: Db, id: string) {
  return db.attendanceCorrectionRequest.findUnique({
    where: { id },
    include: { attendance: true },
  });
}

export async function updateCorrection(
  db: Db,
  id: string,
  data: Prisma.AttendanceCorrectionRequestUpdateInput,
) {
  return db.attendanceCorrectionRequest.update({ where: { id }, data });
}

export async function pendingExcuseForSessionUser(
  db: Db,
  sessionId: string,
  userId: string,
) {
  return db.attendanceExcuseRequest.findFirst({
    where: { sessionId, userId, status: "PENDING" },
  });
}

export async function pendingCorrectionForAttendance(
  db: Db,
  attendanceId: string,
  userId: string,
) {
  return db.attendanceCorrectionRequest.findFirst({
    where: { attendanceId, userId, status: "PENDING" },
  });
}
