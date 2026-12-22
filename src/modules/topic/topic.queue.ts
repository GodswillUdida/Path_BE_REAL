import { createQueue } from "@/lib/queues/create-queue";
import { QUEUE_NAMES } from "@/lib/queues/registry";

export interface VideoProcessingJob {
  topicId: string;
  filePath: string;
  bunnyTitle: string;
}

export const topicVideoQueue = createQueue<VideoProcessingJob>(
  QUEUE_NAMES.TOPIC_VIDEO,
  { attempts: 3, backoff: { type: "exponential", delay: 10_000 } },
);

export async function enqueueVideoProcessing(job: VideoProcessingJob) {
  return topicVideoQueue.add("process-video", job, { jobId: job.topicId });
}

/**
 * Reuses the topic's stable job ID while allowing a failed/completed delivery
 * to be retried with a newly staged file. A live job keeps ownership of its
 * original file; callers must clean up a replacement file when false is
 * returned.
 */
export async function reenqueueVideoProcessing(
  job: VideoProcessingJob,
): Promise<boolean> {
  const existing = await topicVideoQueue.getJob(job.topicId);

  if (existing) {
    const state = await existing.getState();
    if (state !== "completed" && state !== "failed") return false;
    await existing.remove();
  }

  const queued = await enqueueVideoProcessing(job);
  // BullMQ may return the job inserted by a concurrent retry with the same ID.
  return queued.data.filePath === job.filePath;
}