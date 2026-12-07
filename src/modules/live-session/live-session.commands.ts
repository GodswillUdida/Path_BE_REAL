import { withTransaction, type Tx } from "@/utils/withTransaction";
import { badRequest, conflict, notFound } from "@/utils/errors";
import { fanOutNotifications } from "@/modules/notifications/notification.service";
import * as repo from "./live-session.repo";
import type { CreateLiveSessionInput, UpdateLiveSessionInput } from "./live-session.schema";
import type { LiveSessionStatus } from "@prisma/client";

type Actor = { id: string; role: string };

const TRANSITIONS: Record<LiveSessionStatus, LiveSessionStatus[]> = {
  SCHEDULED: ["LIVE", "CANCELLED", "ENDED"],
  LIVE: ["ENDED", "CANCELLED"],
  ENDED: [],
  CANCELLED: [],
};

function assertTransition(from: LiveSessionStatus, to: LiveSessionStatus) {
  if (from === to) return;
  const allowed = TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw conflict(`Cannot transition live session from ${from} to ${to}`, {
      code: "INVALID_STATUS_TRANSITION",
      from,
      to,
      allowed,
    });
  }
}

export async function createLiveSessionCommand(
  actor: Actor,
  input: CreateLiveSessionInput,
) {
  const prisma = (await import("@/lib/prisma")).default;
  return repo.createSession(prisma, {
    title: input.title,
    description: input.description ?? null,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    provider: input.provider,
    joinUrl: input.joinUrl ?? null,
    passcode: input.passcode ?? null,
    fallbackJoinUrl: input.fallbackJoinUrl ?? null,
    roomName: input.roomName ?? null,
    meetingAccountId: input.meetingAccountId ?? null,
    hostId: input.hostId ?? actor.id,
    courseId: input.courseId ?? null,
    listedPublicly: input.listedPublicly,
    cohortIds: input.cohortIds,
  });
}

export async function updateLiveSessionCommand(
  actor: Actor,
  id: string,
  input: UpdateLiveSessionInput,
) {
  const prisma = (await import("@/lib/prisma")).default;
  const existing = await repo.findById(prisma, id, true);
  if (!existing) throw notFound("Live session not found");
  if (existing.status === "CANCELLED" || existing.status === "ENDED") {
    throw conflict(`Cannot update a ${existing.status} session`);
  }

  const startsAt = input.startsAt ?? existing.startsAt;
  const endsAt = input.endsAt ?? existing.endsAt;
  if (endsAt <= startsAt) {
    throw badRequest("endsAt must be after startsAt");
  }

  return repo.updateSession(prisma, id, {
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.startsAt !== undefined ? { startsAt: input.startsAt } : {}),
    ...(input.endsAt !== undefined ? { endsAt: input.endsAt } : {}),
    ...(input.provider !== undefined ? { provider: input.provider } : {}),
    ...(input.joinUrl !== undefined ? { joinUrl: input.joinUrl } : {}),
    ...(input.passcode !== undefined ? { passcode: input.passcode } : {}),
    ...(input.fallbackJoinUrl !== undefined
      ? { fallbackJoinUrl: input.fallbackJoinUrl }
      : {}),
    ...(input.roomName !== undefined ? { roomName: input.roomName } : {}),
    ...(input.meetingAccountId !== undefined
      ? {
          meetingAccount: input.meetingAccountId
            ? { connect: { id: input.meetingAccountId } }
            : { disconnect: true },
        }
      : {}),
    ...(input.hostId !== undefined
      ? {
          host: input.hostId
            ? { connect: { id: input.hostId } }
            : { disconnect: true },
        }
      : {}),
    ...(input.listedPublicly !== undefined
      ? { listedPublicly: input.listedPublicly }
      : {}),
  });
}

export async function transitionLiveSessionCommand(
  actor: Actor,
  id: string,
  to: LiveSessionStatus,
  reason?: string,
) {
  return withTransaction(async (tx: Tx) => {
    const existing = await repo.findById(tx, id, true);
    if (!existing) throw notFound("Live session not found");
    assertTransition(existing.status, to);

    const updated = await repo.setStatus(tx, id, to, {
      cancelledReason: to === "CANCELLED" ? reason ?? null : undefined,
    });

    if (to === "CANCELLED") {
      const cohortIds = await repo.listCohortIdsForSession(tx, id);
      const recipientMap = new Map<string, { userId: string }>();
      for (const cohortId of cohortIds) {
        const members = await tx.cohortMember.findMany({
          where: {
            cohortId,
            status: "ACTIVE",
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
            student: { status: "ACTIVE" },
          },
          select: { userId: true },
        });
        for (const m of members) recipientMap.set(m.userId, { userId: m.userId });
      }
      await fanOutNotifications(
        Array.from(recipientMap.values()),
        {
          type: "LIVE_SESSION_CANCELLED",
          title: `Cancelled: ${existing.title}`,
          body: reason ?? "This live session has been cancelled.",
          refType: "LiveSession",
          refId: id,
          data: { liveSessionId: id },
          dedupeKey: `live-cancelled:${id}`,
        },
        tx,
      );
    }

    return updated;
  });
}

export async function notifySessionScheduled(sessionId: string, title: string) {
  const prisma = (await import("@/lib/prisma")).default;
  const cohortIds = await repo.listCohortIdsForSession(prisma, sessionId);
  const recipientMap = new Map<string, { userId: string }>();
  for (const cohortId of cohortIds) {
    const members = await prisma.cohortMember.findMany({
      where: {
        cohortId,
        status: "ACTIVE",
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        student: { status: "ACTIVE" },
      },
      select: { userId: true },
    });
    for (const m of members) recipientMap.set(m.userId, { userId: m.userId });
  }
  return fanOutNotifications(Array.from(recipientMap.values()), {
    type: "LIVE_SESSION_SCHEDULED",
    title: `Upcoming: ${title}`,
    body: "A new live session has been scheduled for your cohort.",
    refType: "LiveSession",
    refId: sessionId,
    data: { liveSessionId: sessionId },
    dedupeKey: `live-scheduled:${sessionId}`,
  });
}
