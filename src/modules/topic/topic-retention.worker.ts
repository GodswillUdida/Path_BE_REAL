import { createQueue } from "@/lib/queues/create-queue";
import { createWorker } from "@/lib/queues/create-worker";
import { QUEUE_NAMES } from "@/lib/queues/registry";
import logger from "@/utils/logger";
import { BunnyClient } from "@/utils/bunny.client";
import { deleteFromBunnyStorage } from "@/utils/bunny.storage.client";
import * as repo from "./topic.repo";

const DAY_MS = 24 * 60 * 60 * 1_000;
const RETENTION_DAYS = Number.parseInt(process.env.TOPIC_RETENTION_DAYS ?? "30", 10);
const BATCH_SIZE = 50;

if (!Number.isInteger(RETENTION_DAYS) || RETENTION_DAYS < 1) {
  throw new Error("TOPIC_RETENTION_DAYS must be a positive integer");
}

type RetentionPurgeJob = Record<string, never>;

const queue = createQueue<RetentionPurgeJob>(QUEUE_NAMES.TOPIC_RETENTION_PURGE, {
  attempts: 3,
  backoff: { type: "exponential", delay: 30_000 },
});

async function purgeExpiredTopics(): Promise<void> {
  const cutoff = new Date(Date.now() - RETENTION_DAYS * DAY_MS);
  const topics = await repo.findSoftDeletedTopicsForRetentionPurge(cutoff, BATCH_SIZE);

  for (const topic of topics) {
    let remoteCleanupSucceeded = true;

    const storageKeys = topic.resources
      .filter((resource) => resource.type !== "LINK" && resource.storageKey)
      .map((resource) => resource.storageKey as string);

    for (const storageKey of storageKeys) {
      try {
        await deleteFromBunnyStorage(storageKey);
      } catch (error) {
        remoteCleanupSucceeded = false;
        logger.warn("Topic retention purge could not delete Bunny Storage object", {
          topicId: topic.id,
          storageKey,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const videoAsset = topic.videoAsset;
    if (videoAsset?.providerAssetId) {
      if (videoAsset.provider !== "BUNNY") {
        remoteCleanupSucceeded = false;
        logger.warn("Topic retention purge skipped unsupported video provider", {
          topicId: topic.id,
          provider: videoAsset.provider,
        });
      } else {
        try {
          const deleted = await BunnyClient.deleteVideo(videoAsset.providerAssetId);
          if (!deleted) {
            remoteCleanupSucceeded = false;
            logger.warn("Bunny Stream did not confirm video deletion; retaining soft-deleted topic", {
              topicId: topic.id,
              providerAssetId: videoAsset.providerAssetId,
            });
          }
        } catch (error) {
          remoteCleanupSucceeded = false;
          logger.warn("Topic retention purge could not delete Bunny Stream video", {
            topicId: topic.id,
            providerAssetId: videoAsset.providerAssetId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    // Keep the soft-deleted DB record if any remote deletion failed. The
    // daily repeat job retries it; successful remote deletes are idempotent.
    if (!remoteCleanupSucceeded) continue;

    const deleted = await repo.hardDeleteSoftDeletedTopic(topic.id, cutoff);
    if (deleted) {
      logger.info("Purged expired soft-deleted topic and remote media", {
        topicId: topic.id,
        storageObjectCount: storageKeys.length,
        retentionDays: RETENTION_DAYS,
      });
    }
  }
}

export const topicRetentionPurgeWorker = createWorker<RetentionPurgeJob>(
  QUEUE_NAMES.TOPIC_RETENTION_PURGE,
  async () => purgeExpiredTopics(),
  { concurrency: 1 },
);

void queue
  .add(
    "purge-expired-topics",
    {},
    {
      jobId: "daily-topic-retention-purge",
      repeat: { every: DAY_MS },
    },
  )
  .catch((error: unknown) => {
    logger.error("Failed to schedule topic retention purge", {
      error: error instanceof Error ? error.message : String(error),
    });
  });
