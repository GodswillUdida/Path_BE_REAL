import type { Job } from "bullmq";
import { createWorker } from "@/lib/queues/create-worker";
import { QUEUE_NAMES } from "@/lib/queues/registry";
import { deliverPostPaymentNotifications } from "../payment/payment.notifications";
import type { NotificationJob } from "./notifcation.queue";
import { notificationQueue } from "./notifcation.queue";
import {
  executeScheduledPublish,
  reconcileScheduledAnnouncements,
} from "../announcement/announcement.schedule";
import logger from "@/utils/logger";

async function processNotification(job: Job<NotificationJob>): Promise<void> {
  switch (job.data.kind) {
    case "post-payment":
      await deliverPostPaymentNotifications(job.data.orderId);
      return;
    case "announce-publish":
      await executeScheduledPublish(job.data.announcementId);
      return;
    case "announce-reconcile":
      await reconcileScheduledAnnouncements();
      return;
    default:
      return;
  }
}

export const notificationWorker = createWorker<NotificationJob>(
  QUEUE_NAMES.NOTIFICATIONS,
  processNotification,
  { concurrency: 5 },
);

/**
 * Idempotent multi-instance registration of the reconcile repeatable job.
 * Fixed jobId prevents duplicate repeatables across worker processes.
 */
export async function registerAnnouncementReconcileJob(): Promise<void> {
  try {
    await notificationQueue.add(
      "announce-reconcile",
      { kind: "announce-reconcile" },
      {
        jobId: "announce-reconcile-tick",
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

// Best-effort registration when the worker module loads
void registerAnnouncementReconcileJob();
