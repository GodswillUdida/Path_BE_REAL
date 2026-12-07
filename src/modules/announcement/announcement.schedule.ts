/**
 * announcement.schedule.ts — delayed publish + lease-aware reconciliation.
 */

import prisma from "@/lib/prisma";
import logger from "@/utils/logger";
import { publishAnnouncementCommand } from "./announcement.commands";
import * as repo from "./announcement.repo";
import {
  cancelScheduledAnnouncementPublish,
  scheduleAnnouncementPublish,
} from "./announcement.queue";

const SYSTEM_ACTOR = { id: "system", role: "superadmin" };

export async function executeScheduledPublish(
  announcementId: string,
): Promise<void> {
  const ann = await repo.findById(prisma, announcementId);
  if (!ann) {
    logger.info("ANNOUNCE_PUBLISH_SKIP_MISSING", { announcementId });
    return;
  }

  if (ann.status !== "SCHEDULED") {
    logger.info("ANNOUNCE_PUBLISH_SKIP_STATUS", {
      announcementId,
      status: ann.status,
    });
    return;
  }

  if (ann.scheduledFor && ann.scheduledFor.getTime() > Date.now() + 2_000) {
    logger.info("ANNOUNCE_PUBLISH_RESCHEDULE", {
      announcementId,
      scheduledFor: ann.scheduledFor.toISOString(),
    });
    await scheduleAnnouncementPublish(announcementId, ann.scheduledFor);
    return;
  }

  try {
    await publishAnnouncementCommand(SYSTEM_ACTOR, announcementId, {
      fromScheduler: true,
    });
    logger.info("ANNOUNCE_PUBLISH_OK", { announcementId });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "ALREADY_PUBLISHED") {
      logger.info("ANNOUNCE_PUBLISH_ALREADY", { announcementId });
      return;
    }
    logger.error("ANNOUNCE_PUBLISH_FAILED", {
      announcementId,
      message: (err as Error).message,
    });
    throw err;
  }
}

export async function reconcileScheduledAnnouncements(): Promise<{
  due: number;
  scheduled: number;
  expiredLeases: number;
}> {
  const now = new Date();

  const due = await prisma.announcement.findMany({
    where: {
      deletedAt: null,
      status: "SCHEDULED",
      scheduledFor: { lte: now },
    },
    select: { id: true, scheduledFor: true },
    orderBy: { scheduledFor: "asc" },
    take: 200,
  });
  for (const row of due) {
    await scheduleAnnouncementPublish(row.id, row.scheduledFor ?? now);
  }

  const upcoming = await prisma.announcement.findMany({
    where: {
      deletedAt: null,
      status: "SCHEDULED",
      scheduledFor: { gt: now },
    },
    select: { id: true, scheduledFor: true },
    orderBy: { scheduledFor: "asc" },
    take: 200,
  });
  let scheduled = 0;
  for (const row of upcoming) {
    if (row.scheduledFor) {
      const ok = await scheduleAnnouncementPublish(row.id, row.scheduledFor);
      if (ok) scheduled += 1;
    }
  }

  const expired = await repo.listExpiredPublishingIds(prisma, 50);
  let expiredLeases = 0;
  for (const row of expired) {
    try {
      await publishAnnouncementCommand(SYSTEM_ACTOR, row.id, {
        reclaimExpired: true,
      });
      expiredLeases += 1;
    } catch (err) {
      logger.error("ANNOUNCE_LEASE_RECOVER_FAILED", {
        announcementId: row.id,
        message: (err as Error).message,
      });
    }
  }

  logger.info("ANNOUNCE_RECONCILE", {
    due: due.length,
    scheduled,
    expiredLeases,
  });
  return { due: due.length, scheduled, expiredLeases };
}

export { cancelScheduledAnnouncementPublish, scheduleAnnouncementPublish };
