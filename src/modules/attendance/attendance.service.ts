/**
 * attendance.service.ts -- orchestration, authorization, QR, roster, recalculation.
 */

import crypto from "crypto";
import prisma from "@/lib/prisma";
import { withTransaction, type Tx } from "@/utils/withTransaction";
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
} from "@/utils/errors";
import {
  requireCommunityAccess,
  requireCohortManage,
} from "@/modules/community/community.access";
import { createNotification } from "@/modules/notifications/notification.service";
import * as repo from "./attendance.repo";
import {
  calculateAttendedDuration,
  deriveOutcome,
  computeAttendancePercentage,
} from "./attendance.calculation";
import { ATTENDANCE_DEFAULTS } from "./attendance.policy";

type Actor = { id: string; role: string };

function isStaff(role: string) {
  return role === "admin" || role === "superadmin";
}

function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function generateToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

async function assertSessionManage(actor: Actor, sessionId: string) {
  const session = await repo.findSessionForAttendance(prisma, sessionId);
  if (!session) throw notFound("Live session not found");
  if (isStaff(actor.role)) return session;

  // Hosting a session is not an authorization grant. Instructor access is
  // derived from current cohort assignments, and a multi-cohort session is
  // manageable only when the instructor is assigned to every linked cohort.
  if (session.cohorts.length === 0) {
    throw forbidden("You cannot manage attendance for this session");
  }

  for (const cohort of session.cohorts) {
    await requireCohortManage(prisma, actor, cohort.cohortId);
  }

  return session;
}

async function assertEligibleParticipant(
  actor: Actor,
  session: NonNullable<Awaited<ReturnType<typeof repo.findSessionForAttendance>>>,
) {
  if (isStaff(actor.role)) return;
  for (const c of session.cohorts) {
    try {
      await requireCommunityAccess(prisma, actor, c.cohortId, "PARTICIPATE");
      return;
    } catch {
      // next
    }
  }
  throw forbidden("You are not eligible for this session");
}

export async function initializeRoster(actor: Actor, sessionId: string) {
  const session = await assertSessionManage(actor, sessionId);
  if (!session.attendanceEnabled) {
    throw badRequest("Attendance is disabled for this session");
  }
  const cohortIds = session.cohorts.map((c) => c.cohortId);
  const roster = await repo.listEligibleRosterUserIds(prisma, cohortIds);
  const sessionSeconds = Math.floor(
    (session.endsAt.getTime() - session.startsAt.getTime()) / 1000,
  );
  const req = Math.ceil(sessionSeconds * ATTENDANCE_DEFAULTS.minAttendanceRatio);

  let created = 0;
  for (const r of roster) {
    const existing = await repo.findAttendance(prisma, sessionId, r.userId);
    if (existing) continue;
    await repo.upsertAttendanceRow(prisma, {
      sessionId,
      userId: r.userId,
      cohortId: r.cohortId,
      outcome: "UNVERIFIED",
      state: "PROVISIONAL",
      requiredSeconds: req,
    });
    created += 1;
  }
  return { rosterSize: roster.length, created };
}

export async function recalculateUserAttendance(
  sessionId: string,
  userId: string,
  opts?: { excused?: boolean; db?: typeof prisma | Tx },
) {
  const db = opts?.db ?? prisma;
  const session = await repo.findSessionForAttendance(db, sessionId);
  if (!session) throw notFound("Live session not found");

  const events = await repo.listIntervalEvents(db, sessionId, userId);
  const intervalEvents = events.map((e) => ({
    type: e.type as "CHECK_IN" | "CHECK_OUT" | "PROVIDER_JOIN" | "PROVIDER_LEAVE",
    occurredAt: e.occurredAt,
  }));

  const graceEnd = new Date(
    session.endsAt.getTime() +
      ATTENDANCE_DEFAULTS.missingCheckoutGraceMinutes * 60_000,
  );
  const duration = calculateAttendedDuration(
    intervalEvents,
    session.startsAt,
    graceEnd,
  );

  const firstIn = intervalEvents.find(
    (e) => e.type === "CHECK_IN" || e.type === "PROVIDER_JOIN",
  );
  const outs = intervalEvents.filter(
    (e) => e.type === "CHECK_OUT" || e.type === "PROVIDER_LEAVE",
  );
  const lastOut = outs.length ? outs[outs.length - 1]!.occurredAt : null;

  const outcome = deriveOutcome({
    sessionStartsAt: session.startsAt,
    sessionEndsAt: session.endsAt,
    attendedSeconds: duration.attendedSeconds,
    firstCheckInAt: firstIn?.occurredAt ?? null,
    lastCheckOutAt: lastOut,
    openInterval: duration.openInterval,
    excused: opts?.excused ?? false,
  });

  const att = await repo.upsertAttendanceRow(db, {
    sessionId,
    userId,
    attendedSeconds: outcome.attendedSeconds,
    requiredSeconds: outcome.requiredSeconds,
    firstCheckInAt: firstIn?.occurredAt ?? null,
    lastCheckOutAt: lastOut,
    lateBySeconds: outcome.lateBySeconds,
    leftEarlySeconds: outcome.leftEarlySeconds,
    outcome: outcome.outcome,
    calculationMeta: {
      intervals: duration.intervals.map((i) => ({
        start: i.start.toISOString(),
        end: i.end.toISOString(),
        seconds: i.seconds,
      })),
      openInterval: duration.openInterval,
      qualifies: outcome.qualifies,
    },
  });

  return att;
}

export async function openQrCheckIn(actor: Actor, sessionId: string) {
  const session = await assertSessionManage(actor, sessionId);
  if (!session.qrAttendanceEnabled) {
    throw badRequest("QR attendance is not enabled for this session");
  }
  if (session.status === "CANCELLED" || session.status === "ENDED") {
    throw conflict("Cannot open QR for a cancelled or ended session");
  }

  const raw = generateToken();
  const tokenHash = hashToken(raw);
  const expiresAt = new Date(
    Date.now() + ATTENDANCE_DEFAULTS.qrTokenTtlMinutes * 60_000,
  );

  await repo.createToken(prisma, {
    sessionId,
    tokenHash,
    purpose: "CHECK_IN",
    expiresAt,
    createdById: actor.id,
    maxUses: null,
  });

  return {
    token: raw,
    expiresAt,
    sessionId,
    purpose: "CHECK_IN" as const,
  };
}

export async function qrCheckIn(actor: Actor, rawToken: string) {
  const now = new Date();
  const tokenHash = hashToken(rawToken);
  const token = await repo.findValidToken(prisma, tokenHash, now);
  if (!token) throw forbidden("Invalid or expired check-in token");

  if (token.maxUses != null && token.usedCount >= token.maxUses) {
    throw forbidden("Check-in token use limit reached");
  }

  const session = await repo.findSessionForAttendance(prisma, token.sessionId);
  if (!session || !session.attendanceEnabled) {
    throw notFound("Session not available for attendance");
  }

  const windowStart = new Date(session.startsAt.getTime() - 15 * 60_000);
  const windowEnd = new Date(
    session.endsAt.getTime() +
      ATTENDANCE_DEFAULTS.missingCheckoutGraceMinutes * 60_000,
  );
  if (now < windowStart || now > windowEnd) {
    throw forbidden("Check-in is outside the allowed session window");
  }

  await assertEligibleParticipant(actor, session);

  const externalEventId = `qr-in:${token.id}:${actor.id}`;

  await withTransaction(async (tx) => {
    let att = await repo.findAttendance(tx, session.id, actor.id);
    if (!att) {
      const cohortIds = session.cohorts.map((c) => c.cohortId);
      const roster = await repo.listEligibleRosterUserIds(tx, cohortIds, now);
      const match = roster.find((r) => r.userId === actor.id);
      att = await repo.upsertAttendanceRow(tx, {
        sessionId: session.id,
        userId: actor.id,
        cohortId: match?.cohortId ?? null,
      });
    }

    await repo.createEvent(tx, {
      sessionId: session.id,
      attendanceId: att.id,
      userId: actor.id,
      type: "CHECK_IN",
      source: "QR",
      occurredAt: now,
      externalEventId,
      recordedById: actor.id,
    });

    await repo.incrementTokenUse(tx, token.id);
  });

  return recalculateUserAttendance(session.id, actor.id);
}

export async function qrCheckOut(actor: Actor, rawToken: string) {
  const now = new Date();
  const tokenHash = hashToken(rawToken);
  const token = await repo.findValidToken(prisma, tokenHash, now);
  if (!token) throw forbidden("Invalid or expired check-out token");

  const session = await repo.findSessionForAttendance(prisma, token.sessionId);
  if (!session) throw notFound("Session not found");
  await assertEligibleParticipant(actor, session);

  const externalEventId = `qr-out:${token.id}:${actor.id}:${Math.floor(now.getTime() / 60_000)}`;

  await withTransaction(async (tx) => {
    const att = await repo.findAttendance(tx, session.id, actor.id);
    await repo.createEvent(tx, {
      sessionId: session.id,
      attendanceId: att?.id,
      userId: actor.id,
      type: "CHECK_OUT",
      source: "QR",
      occurredAt: now,
      externalEventId,
      recordedById: actor.id,
    });
  });

  return recalculateUserAttendance(session.id, actor.id);
}

export async function submitManualSheet(
  actor: Actor,
  sessionId: string,
  entries: Array<{ userId: string; present: boolean }>,
) {
  const session = await assertSessionManage(actor, sessionId);
  const cohortIds = session.cohorts.map((c) => c.cohortId);
  const roster = await repo.listEligibleRosterUserIds(prisma, cohortIds);
  const eligible = new Set(roster.map((r) => r.userId));

  const results = [];
  for (const entry of entries) {
    if (!eligible.has(entry.userId)) {
      results.push({ userId: entry.userId, error: "NOT_ON_ROSTER" });
      continue;
    }
    await withTransaction(async (tx) => {
      const match = roster.find((r) => r.userId === entry.userId);
      const att = await repo.upsertAttendanceRow(tx, {
        sessionId,
        userId: entry.userId,
        cohortId: match?.cohortId,
      });
      const type = entry.present ? "MANUAL_PRESENT" : "MANUAL_ABSENT";
      await repo.createEvent(tx, {
        sessionId,
        attendanceId: att.id,
        userId: entry.userId,
        type,
        source: "MANUAL_SHEET",
        occurredAt: new Date(),
        externalEventId: `sheet:${sessionId}:${entry.userId}:${type}`,
        recordedById: actor.id,
      });
      await repo.writeAudit(tx, {
        attendanceId: att.id,
        sessionId,
        userId: entry.userId,
        actorId: actor.id,
        action: "MANUAL_SHEET",
        after: { present: entry.present },
      });
    });

    if (entry.present) {
      await repo.createEvent(prisma, {
        sessionId,
        userId: entry.userId,
        type: "CHECK_IN",
        source: "MANUAL_SHEET",
        occurredAt: session.startsAt,
        externalEventId: `sheet-in:${sessionId}:${entry.userId}`,
      });
      await repo.createEvent(prisma, {
        sessionId,
        userId: entry.userId,
        type: "CHECK_OUT",
        source: "MANUAL_SHEET",
        occurredAt: session.endsAt,
        externalEventId: `sheet-out:${sessionId}:${entry.userId}`,
      });
      const row = await recalculateUserAttendance(sessionId, entry.userId);
      results.push({ userId: entry.userId, attendance: row });
    } else {
      const row = await repo.upsertAttendanceRow(prisma, {
        sessionId,
        userId: entry.userId,
        outcome: "ABSENT",
        attendedSeconds: 0,
        evidenceSource: "MANUAL_SHEET",
      });
      results.push({ userId: entry.userId, attendance: row });
    }
  }
  return results;
}

export async function getMyAttendance(actor: Actor, page: number, limit: number) {
  const skip = (page - 1) * limit;
  const { rows, total } = await repo.listUserAttendance(prisma, actor.id, {
    skip,
    take: limit,
  });
  const summary = computeAttendancePercentage(
    rows.map((r) => ({ outcome: r.outcome })),
  );
  return {
    data: rows,
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
      summary,
    },
  };
}

export async function getSessionAttendance(actor: Actor, sessionId: string) {
  await assertSessionManage(actor, sessionId);
  const rows = await repo.listSessionAttendance(prisma, sessionId);
  const summary = computeAttendancePercentage(
    rows.map((r) => ({ outcome: r.outcome })),
  );
  return { data: rows, meta: { summary } };
}

export async function getOwnSessionAttendance(actor: Actor, sessionId: string) {
  const session = await repo.findSessionForAttendance(prisma, sessionId);
  if (!session) throw notFound("Live session not found");
  await assertEligibleParticipant(actor, session);
  const row = await repo.findAttendance(prisma, sessionId, actor.id);
  if (!row) throw notFound("Attendance record not found");
  return row;
}

export async function submitExcuse(
  actor: Actor,
  input: {
    sessionId: string;
    timing: "ADVANCE" | "RETRO";
    reasonCategory: string;
    explanation?: string;
    evidenceUrl?: string;
  },
) {
  const session = await repo.findSessionForAttendance(prisma, input.sessionId);
  if (!session) throw notFound("Live session not found");
  await assertEligibleParticipant(actor, session);

  const pending = await repo.pendingExcuseForSessionUser(
    prisma,
    input.sessionId,
    actor.id,
  );
  if (pending) throw conflict("A pending excuse request already exists");

  const att = await repo.findAttendance(prisma, input.sessionId, actor.id);
  return repo.createExcuse(prisma, {
    sessionId: input.sessionId,
    userId: actor.id,
    attendanceId: att?.id,
    timing: input.timing,
    reasonCategory: input.reasonCategory,
    explanation: input.explanation,
    evidenceUrl: input.evidenceUrl,
  });
}

export async function reviewExcuse(
  actor: Actor,
  requestId: string,
  decision: "APPROVED" | "REJECTED",
  reason?: string,
 ) {
  if (!isStaff(actor.role)) {
    throw forbidden("Only administrators can review attendance excuse requests");
  }

  const req = await repo.findExcuse(prisma, requestId);
  if (!req) throw notFound("Excuse request not found");
  if (req.status !== "PENDING") throw conflict("Request is not pending");
  if (req.userId === actor.id) throw forbidden("Cannot review your own request");

  await assertSessionManage(actor, req.sessionId);

  const updated = await repo.updateExcuse(prisma, requestId, {
    status: decision,
    reviewedBy: { connect: { id: actor.id } },
    reviewReason: reason ?? null,
    reviewedAt: new Date(),
  });

  if (decision === "APPROVED") {
    await recalculateUserAttendance(req.sessionId, req.userId, {
      excused: true,
    });
    await repo.writeAudit(prisma, {
      attendanceId: req.attendanceId,
      sessionId: req.sessionId,
      userId: req.userId,
      actorId: actor.id,
      action: "EXCUSE_APPROVED",
      reason,
    });
  } else {
    await repo.writeAudit(prisma, {
      attendanceId: req.attendanceId,
      sessionId: req.sessionId,
      userId: req.userId,
      actorId: actor.id,
      action: "EXCUSE_REJECTED",
      reason,
    });
  }

  await createNotification({
    userId: req.userId,
    type: "SYSTEM",
    title:
      decision === "APPROVED"
        ? "Excuse request approved"
        : "Excuse request rejected",
    body: reason ?? undefined,
    refType: "AttendanceExcuseRequest",
    refId: requestId,
    dedupeKey: `excuse-${decision.toLowerCase()}:${requestId}`,
  });

  return updated;
}

export async function submitCorrection(
  actor: Actor,
  attendanceId: string,
  explanation: string,
  evidenceUrl?: string,
) {
  const att = await repo.findAttendanceById(prisma, attendanceId);
  if (!att) throw notFound("Attendance not found");
  if (att.userId !== actor.id) throw forbidden("Not your attendance record");

  const pending = await repo.pendingCorrectionForAttendance(
    prisma,
    attendanceId,
    actor.id,
  );
  if (pending) throw conflict("A pending correction already exists");

  return repo.createCorrection(prisma, {
    attendanceId,
    userId: actor.id,
    explanation,
    evidenceUrl,
  });
}

export async function reviewCorrection(
  actor: Actor,
  requestId: string,
  decision: "APPROVED" | "REJECTED",
  newOutcome?: string,
  reason?: string,
 ) {
  if (!isStaff(actor.role)) {
    throw forbidden("Only administrators can review attendance correction requests");
  }

  const req = await repo.findCorrection(prisma, requestId);
  if (!req) throw notFound("Correction request not found");
  if (req.status !== "PENDING") throw conflict("Request is not pending");
  if (req.userId === actor.id) throw forbidden("Cannot review your own request");

  await assertSessionManage(actor, req.attendance.sessionId);

  const previousOutcome = req.attendance.outcome;

  if (decision === "APPROVED") {
    if (!newOutcome) throw badRequest("newOutcome is required when approving");
    await repo.upsertAttendanceRow(prisma, {
      sessionId: req.attendance.sessionId,
      userId: req.attendance.userId,
      outcome: newOutcome,
      evidenceSource: "ADMIN",
    });
    await repo.createEvent(prisma, {
      sessionId: req.attendance.sessionId,
      attendanceId: req.attendanceId,
      userId: req.attendance.userId,
      type: "ADMIN_CORRECTION",
      source: "ADMIN",
      occurredAt: new Date(),
      externalEventId: `correction:${requestId}`,
      recordedById: actor.id,
      meta: { previousOutcome, newOutcome },
    });
  }

  const updated = await repo.updateCorrection(prisma, requestId, {
    status: decision,
    reviewedBy: { connect: { id: actor.id } },
    reviewReason: reason ?? null,
    reviewedAt: new Date(),
    previousOutcome: previousOutcome as any,
    newOutcome: (newOutcome as any) ?? null,
  });

  await repo.writeAudit(prisma, {
    attendanceId: req.attendanceId,
    sessionId: req.attendance.sessionId,
    userId: req.userId,
    actorId: actor.id,
    action: `CORRECTION_${decision}`,
    reason,
    before: { outcome: previousOutcome },
    after: { outcome: newOutcome ?? previousOutcome },
  });

  await createNotification({
    userId: req.userId,
    type: "SYSTEM",
    title:
      decision === "APPROVED"
        ? "Attendance correction approved"
        : "Attendance correction rejected",
    body: reason ?? undefined,
    refType: "AttendanceCorrectionRequest",
    refId: requestId,
    dedupeKey: `correction-${decision.toLowerCase()}:${requestId}`,
  });

  return updated;
}

export async function finalizeSessionAttendance(actor: Actor, sessionId: string) {
  await assertSessionManage(actor, sessionId);
  const rows = await repo.listSessionAttendance(prisma, sessionId);
  let finalized = 0;
  for (const row of rows) {
    if (row.state === "FINALIZED") continue;
    if (row.outcome === "UNVERIFIED") continue;
    await repo.upsertAttendanceRow(prisma, {
      sessionId,
      userId: row.userId,
      state: "FINALIZED",
    });
    await prisma.liveSessionAttendance.update({
      where: { id: row.id },
      data: { finalizedAt: new Date(), finalizedById: actor.id },
    });
    finalized += 1;
  }
  await repo.writeAudit(prisma, {
    sessionId,
    actorId: actor.id,
    action: "SESSION_FINALIZE",
    after: { finalized },
  });
  return {
    finalized,
    skippedUnverified: rows.filter((r) => r.outcome === "UNVERIFIED").length,
  };
}

export async function reconcileSession(actor: Actor | null, sessionId: string) {
  if (actor) await assertSessionManage(actor, sessionId);
  const rows = await repo.listSessionAttendance(prisma, sessionId);
  for (const row of rows) {
    if (row.outcome === "EXCUSED") {
      await recalculateUserAttendance(sessionId, row.userId, { excused: true });
    } else {
      await recalculateUserAttendance(sessionId, row.userId);
    }
  }
  return { reconciled: rows.length };
}

export function meetsAttendanceRequirement(
  rows: Array<{ outcome: string }>,
  policy = ATTENDANCE_DEFAULTS,
): { ok: boolean; percentage: number | null; required: boolean } {
  if (!policy.attendanceRequired) {
    return { ok: true, percentage: null, required: false };
  }
  const stats = computeAttendancePercentage(rows);
  const ok =
    stats.percentage !== null &&
    stats.percentage >= policy.minAttendanceRatio * 100;
  return { ok, percentage: stats.percentage, required: true };
}
