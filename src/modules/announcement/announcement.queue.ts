/**
 * announcement.queue.ts — schedule/cancel delayed publish jobs on NOTIFICATIONS queue.
 */

import { notificationQueue } from "@/modules/notifications/notifcation.queue";
import logger from "@/utils/logger";

export function publishJobId(announcementId: string) {
  return `announce-publish-${announcementId}`;
}

const RECONCILE_JOB_ID = "announce-reconcile-tick";

export async function scheduleAnnouncementPublish(
  announcementId: string,
  scheduledFor: Date,
): Promise<boolean> {
  const jobId = publishJobId(announcementId);
  const delay = Math.max(0, scheduledFor.getTime() - Date.now());

  try {
    try {
      const existing = await notificationQueue.getJob(jobId);
      if (existing) {
        const state = await existing.getState();
        if (state === "delayed" || state === "waiting" || state === "waiting-children") {
          await existing.remove();
        }
      }
    } catch {
      // best-effort
    }

    await notificationQueue.add(
      "announce-publish",
      { kind: "announce-publish", announcementId },
      {
        jobId,
        delay,
        attempts: 5,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: true,
        removeOnFail: 100,
      },
    );
    return true;
  } catch (err) {
    logger.error("ANNOUNCE_PUBLISH_SCHEDULE_FAILED", {
      announcementId,
      message: (err as Error).message,
    });
    return false;
  }
}

export async function cancelScheduledAnnouncementPublish(
  announcementId: string,
): Promise<void> {
  const jobId = publishJobId(announcementId);
  try {
    const existing = await notificationQueue.getJob(jobId);
    if (!existing) return;
    const state = await existing.getState();
    if (state === "delayed" || state === "waiting" || state === "waiting-children") {
      await existing.remove();
    }
  } catch (err) {
    logger.error("ANNOUNCE_PUBLISH_CANCEL_FAILED", {
      announcementId,
      message: (err as Error).message,
    });
  }
}

export async function ensureAnnounceReconcileJob(): Promise<void> {
  try {
    await notificationQueue.add(
      "announce-reconcile",
      { kind: "announce-reconcile" },
      {
        jobId: RECONCILE_JOB_ID,
        repeat: { every: 5 * 60_000 },
        removeOnComplete: true,
        removeOnFail: 50,
      },
    );
  } catch (err) {
    logger.info("ANNOUNCE_RECONCILE_REGISTER", {
      message: (err as Error).message,
    });
  }
}
