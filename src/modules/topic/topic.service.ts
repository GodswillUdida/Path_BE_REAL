/**
 * topic.service.ts
 *
 * Orchestrates Topic lifecycle, video processing, resource uploads,
 * signed playback, and Bunny webhooks.
 *
 * Resource model (async):
 * - LINK  → persisted immediately as READY
 * - FILE  → persisted as QUEUED with a deterministic storageKey;
 *           resource.worker.ts performs the Bunny Storage upload and
 *           transitions status to READY / FAILED.
 *
 * Video model remains unchanged (topic.worker.ts + Bunny Stream).
 */

import fs from "fs/promises";
import { createReadStream } from "fs";
import crypto from "crypto";
import { Prisma, ResourceStatus, ResourceType } from "@prisma/client";
import type { VideoStatus } from "@prisma/client";

import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  serviceUnavailable,
} from "../../utils/errors";
import logger from "@/utils/logger";
import { withMetrics } from "../../utils/observability";
import { BunnyClient } from "@/utils/bunny.client";
import {
  generateResourceStorageKey,
  deleteFromBunnyStorage,
  sanitizeFileName,
} from "@/utils/bunny.storage.client";
import type {
  CreateTopicInput,
  TopicResourceCreateEntry,
  TopicResourceUpdateEntry,
  UpdateTopicInput,
} from "./topic.schema";
import * as repo from "./topic.repo";
import type {
  ResolvedResourceRecord,
  ResourceUpdateOp,
  TopicWithAssets,
} from "./topic.repo";
import {
  enqueueVideoProcessing,
  reenqueueVideoProcessing,
} from "./topic.queue";
import {
  enqueueResourceUploads,
  reenqueueResourceUpload,
  type ResourceUploadJob,
} from "./resource.queue";
import {
  getCachedTopicList,
  invalidateTopicList,
  setCachedTopicList,
} from "./topic.cache";
import { getBunnyConfig } from "@/config/bunny.config";

const SIGNED_URL_TTL_SECONDS = 10 * 60;

type TopicActor = { id: string; role: string };

function assertCourseWriteAccess(
  actor: TopicActor,
  instructorId: string | null,
  action: string,
): void {
  if (actor.role === "admin" || actor.role === "superadmin") return;
  if (actor.role !== "instructor" || instructorId !== actor.id) {
    throw forbidden(`You do not have permission to ${action} topics on this course`);
  }
}


type BunnyStatus = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

const BUNNY_STATUS_TO_VIDEO_STATUS: Partial<Record<BunnyStatus, VideoStatus>> = {
  0: "QUEUED",
  1: "PROCESSING",
  2: "PROCESSING",
  5: "FAILED",
};

// UPLOADED is an intermediate state in the existing worker lifecycle.
// FAILED may be superseded by a later successful READY webhook, but no
// webhook may move a video back to an earlier processing state.
const VIDEO_STATUS_RANK: Record<VideoStatus, number> = {
  QUEUED: 1,
  PROCESSING: 2,
  UPLOADED: 3,
  FAILED: 4,
  READY: 5,
};

// ─────────────────────────────────────────────────────────────────────────────
// INTERNAL HELPERS
// ─────────────────────────────────────────────────────────────────────────────

async function cleanupTempFiles(files: Express.Multer.File[]): Promise<void> {
  await Promise.all(
    files.map((file) =>
      fs.unlink(file.path).catch((err: unknown) =>
        logger.warn("Failed to clean up temporary upload", {
          path: file.path,
          error: err instanceof Error ? err.message : String(err),
        }),
      ),
    ),
  );
}

async function hashFile(filePath: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}

/**
 * Fingerprints the parsed request and the actual bytes of every uploaded file.
 * This prevents a caller from reusing one key for a different topic payload.
 */
async function fingerprintTopicCreateRequest(
  data: CreateTopicInput,
  videoFile: Express.Multer.File | undefined,
  resourceFiles: Express.Multer.File[],
): Promise<string> {
  const files = await Promise.all(
    [...(videoFile ? [videoFile] : []), ...resourceFiles].map(async (file) => ({
      originalName: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
      sha256: await hashFile(file.path),
    })),
  );

  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ data, files }))
    .digest("hex");
}

type FileCreateEntry = Exclude<
  TopicResourceCreateEntry,
  { type: "LINK" }
>;
type FileAddEntry = Extract<
  TopicResourceUpdateEntry,
  { action: "ADD"; type: Exclude<ResourceType, "LINK"> }
>;
type FileResourceEntry = FileCreateEntry | FileAddEntry;

async function readFileHeader(filePath: string): Promise<Buffer> {
  const handle = await fs.open(filePath, "r");
  try {
    const header = Buffer.alloc(32);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return header.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function detectKnownMimeFromMagic(header: Buffer): string | null {
  if (header.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (header.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    return "application/x-ole-storage";
  }
  if (header.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return "application/zip";
  if (header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (header.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (header.subarray(0, 4).toString("ascii") === "GIF8") return "image/gif";
  if (header.length >= 12 && header.subarray(0, 4).toString("ascii") === "RIFF" &&
      header.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (header.length >= 8 && header.subarray(4, 8).toString("ascii") === "ftyp") return "video/mp4";
  if (header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return "video/webm";
  return null;
}

function isCompatibleDeclaredMime(detectedMime: string, declaredMime: string): boolean {
  const declared = declaredMime.toLowerCase();
  if (detectedMime === "application/x-ole-storage") {
    return declared === "application/msword" ||
      declared === "application/vnd.ms-excel" ||
      declared === "application/vnd.ms-powerpoint" ||
      declared === "application/x-ole-storage";
  }
  if (detectedMime === "application/zip") {
    return declared === "application/zip" ||
      declared.startsWith("application/vnd.openxmlformats-officedocument.");
  }
  return detectedMime === declared;
}

async function validateUploadedVideoFile(file: Express.Multer.File): Promise<void> {
  const header = await readFileHeader(file.path);
  const detectedMime = detectKnownMimeFromMagic(header);
  const declaredMime = file.mimetype.toLowerCase();

  const isMp4Family = declaredMime === "video/mp4" || declaredMime === "video/quicktime";
  const isValid =
    (isMp4Family && detectedMime === "video/mp4") ||
    (declaredMime === "video/webm" && detectedMime === "video/webm");

  if (!isValid) {
    throw badRequest("Uploaded video content does not match a supported video format");
  }
}

/**
 * Resolve a resource using its file signature, not only the multipart MIME
 * header. Known signatures are cross-checked; PDF resources are strict.
 */
async function resolveNewResourceRecord(
  topicId: string,
  entry: FileResourceEntry,
  file: Express.Multer.File,
): Promise<ResolvedResourceRecord> {
  const header = await readFileHeader(file.path);
  const declaredMime = file.mimetype.toLowerCase();
  const detectedMime = detectKnownMimeFromMagic(header);

  if (
    (entry.type === "PDF" &&
      (declaredMime !== "application/pdf" || detectedMime !== "application/pdf")) ||
    (detectedMime !== null && !isCompatibleDeclaredMime(detectedMime, declaredMime))
  ) {
    throw badRequest("Uploaded resource content does not match its declared file type");
  }

  const id = crypto.randomUUID();
  const storageKey = generateResourceStorageKey(
    topicId,
    id,
    sanitizeFileName(file.originalname),
  );

  return {
    id,
    type: entry.type as ResourceType,
    title: entry.title,
    storageKey,
    url: null,
    mimeType: declaredMime,
    sizeBytes: file.size,
    status: ResourceStatus.QUEUED,
  };
}

async function buildResolvedResourcesForCreate(
  topicId: string,
  entries: TopicResourceCreateEntry[],
  files: Express.Multer.File[],
): Promise<ResolvedResourceRecord[]> {
  const fileEntries = entries.filter(
    (entry): entry is FileCreateEntry => entry.type !== "LINK",
  );

  if (fileEntries.length !== files.length) {
    throw badRequest(
      `Resource correlation error: expected ${fileEntries.length} files, received ${files.length}`,
    );
  }

  const resolved: ResolvedResourceRecord[] = [];
  let fileIndex = 0;

  for (const entry of entries) {
    if (entry.type === "LINK") {
      resolved.push({
        id: crypto.randomUUID(),
        type: ResourceType.LINK,
        title: entry.title,
        storageKey: null,
        url: entry.url,
        mimeType: null,
        sizeBytes: null,
        status: ResourceStatus.READY,
      });
      continue;
    }

    resolved.push(await resolveNewResourceRecord(topicId, entry, files[fileIndex++]));
  }

  return resolved;
}

async function buildResourceUpdateOps(
  topicId: string,
  entries: TopicResourceUpdateEntry[],
  newFiles: Express.Multer.File[],
): Promise<ResourceUpdateOp[]> {
  const addFileEntries = entries.filter(
    (entry): entry is FileAddEntry =>
      entry.action === "ADD" && entry.type !== "LINK",
  );

  if (addFileEntries.length !== newFiles.length) {
    throw badRequest(
      `Resource correlation error: expected ${addFileEntries.length} new files, received ${newFiles.length}`,
    );
  }

  const operations: ResourceUpdateOp[] = [];
  let fileIndex = 0;

  for (const entry of entries) {
    if (entry.action === "UPDATE") {
      operations.push({
        action: "UPDATE",
        id: entry.id,
        title: entry.title,
      });
      continue;
    }

    if (entry.type === "LINK") {
      operations.push({
        action: "ADD",
        record: {
          id: crypto.randomUUID(),
          type: ResourceType.LINK,
          title: entry.title,
          storageKey: null,
          url: entry.url,
          mimeType: null,
          sizeBytes: null,
          status: ResourceStatus.READY,
        },
      });
      continue;
    }

    operations.push({
      action: "ADD",
      record: await resolveNewResourceRecord(topicId, entry, newFiles[fileIndex++]),
    });
  }

  return operations;
}

function buildResourceUploadJobs(
  resources: ResolvedResourceRecord[],
  files: Express.Multer.File[],
  topicId: string,
): ResourceUploadJob[] {
  if (resources.length !== files.length) {
    throw new Error(
      `Resource upload correlation error: expected ${resources.length} files, received ${files.length}`,
    );
  }

  return resources.map((resource, index) => {
    if (!resource.storageKey || !resource.mimeType) {
      throw new Error(`Missing upload metadata for resource ${resource.id}`);
    }

    return {
      resourceId: resource.id,
      topicId,
      storageKey: resource.storageKey,
      filePath: files[index].path,
      mimeType: resource.mimeType,
    };
  });
}

type TopicUploadRecoveryResult = {
  videoFailed: boolean;
  failedResourceIds: string[];
};

/**
 * A repeated create request must never create a second topic. It can, however,
 * supply fresh staged files to recover uploads whose previous queue delivery
 * failed. Existing active jobs retain ownership of their original staged file.
 */
async function resumeExistingTopicUploads(
  topic: TopicWithAssets,
  data: CreateTopicInput,
  videoFile: Express.Multer.File | undefined,
  resourceFiles: Express.Multer.File[],
  unqueuedFilePaths: Set<string>,
): Promise<TopicUploadRecoveryResult> {
  let videoFailed = false;
  const failedResourceIds: string[] = [];

  // Validate the complete persisted resource snapshot before enqueueing any
  // recovery job, so a stale/edited topic cannot produce partial side effects.
  if (topic.resources.length !== data.resources.length) {
    throw conflict(
      "This idempotency key belongs to a topic whose resource list has changed.",
    );
  }

  for (let index = 0; index < data.resources.length; index++) {
    const entry = data.resources[index];
    const resource = topic.resources[index];

    if (
      resource.type !== entry.type ||
      resource.title !== entry.title ||
      (entry.type === "LINK" && resource.url !== entry.url) ||
      (entry.type !== "LINK" && (!resource.storageKey || !resource.mimeType))
    ) {
      throw conflict(
        "This idempotency key belongs to a topic whose resource list has changed.",
      );
    }
  }

  const requestedFileEntries = data.resources.filter(
    (resource) => resource.type !== "LINK",
  );
  const persistedFileResources = topic.resources.filter(
    (resource) => resource.type !== ResourceType.LINK,
  );

  if (
    requestedFileEntries.length !== resourceFiles.length ||
    persistedFileResources.length !== resourceFiles.length
  ) {
    throw conflict(
      "This idempotency key belongs to a topic whose resource list has changed.",
    );
  }

  if (videoFile) {
    const videoStatus = topic.videoAsset?.status;

    if (
      topic.contentType !== "VIDEO" ||
      !topic.videoAsset ||
      videoStatus === "READY" ||
      videoStatus === "UPLOADED" ||
      videoStatus === "PROCESSING"
    ) {
      await cleanupTempFiles([videoFile]);
      unqueuedFilePaths.delete(videoFile.path);
    } else {
      const currentVideoStatus = await repo.prepareVideoAssetForRetry(topic.id);

      if (
        currentVideoStatus === null ||
        currentVideoStatus === "READY" ||
        currentVideoStatus === "UPLOADED" ||
        currentVideoStatus === "PROCESSING"
      ) {
        await cleanupTempFiles([videoFile]);
        unqueuedFilePaths.delete(videoFile.path);
      } else {
        try {
          const queued = await reenqueueVideoProcessing({
          topicId: topic.id,
          filePath: videoFile.path,
          bunnyTitle: data.title,
        });

          if (queued) {
            unqueuedFilePaths.delete(videoFile.path);
          } else {
            await cleanupTempFiles([videoFile]);
            unqueuedFilePaths.delete(videoFile.path);
          }
        } catch (error) {
          await repo.recordVideoAssetFailure(
          topic.id,
          "Video upload could not be queued. Please retry the same create request.",
        ).catch((dbError: unknown) =>
          logger.error("Failed to persist video enqueue failure", {
            topicId: topic.id,
            error: dbError instanceof Error ? dbError.message : String(dbError),
          }),
        );
        await cleanupTempFiles([videoFile]);
        unqueuedFilePaths.delete(videoFile.path);
          videoFailed = true;
          logger.error("Failed to re-enqueue topic video", {
            topicId: topic.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
  }

  for (let index = 0; index < resourceFiles.length; index++) {
    const file = resourceFiles[index];
    const resource = persistedFileResources[index];

    if (
      resource.status === "READY" ||
      resource.status === "PROCESSING"
    ) {
      await cleanupTempFiles([file]);
      unqueuedFilePaths.delete(file.path);
      continue;
    }

    const currentResourceStatus = await repo.prepareResourceForRetry(resource.id);

    if (currentResourceStatus !== "QUEUED") {
      await cleanupTempFiles([file]);
      unqueuedFilePaths.delete(file.path);
      continue;
    }

    try {
      const queued = await reenqueueResourceUpload({
        resourceId: resource.id,
        topicId: topic.id,
        storageKey: resource.storageKey,
        filePath: file.path,
        mimeType: resource.mimeType,
      });

      if (queued) {
        unqueuedFilePaths.delete(file.path);
      } else {
        await cleanupTempFiles([file]);
        unqueuedFilePaths.delete(file.path);
      }
    } catch (error) {
      failedResourceIds.push(resource.id);
      await repo.recordResourceFailure(
        resource.id,
        "Upload could not be queued. Please retry the same create request.",
      ).catch((dbError: unknown) =>
        logger.error("Failed to persist resource enqueue failure", {
          resourceId: resource.id,
          error: dbError instanceof Error ? dbError.message : String(dbError),
        }),
      );
      await cleanupTempFiles([file]);
      unqueuedFilePaths.delete(file.path);
      logger.error("Failed to re-enqueue topic resource", {
        topicId: topic.id,
        resourceId: resource.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { videoFailed, failedResourceIds };
}

async function safeDeleteStorageKeys(keys: string[]): Promise<void> {
  if (keys.length === 0) return;

  await Promise.allSettled(
    keys.map((key) =>
      deleteFromBunnyStorage(key).catch((err: unknown) =>
        logger.warn("Failed to delete Bunny Storage object", {
          storageKey: key,
          error: err instanceof Error ? err.message : String(err),
        }),
      ),
    ),
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// CREATE
// ─────────────────────────────────────────────────────────────────────────────

export const createTopic = async (
  moduleId: string,
  data: CreateTopicInput,
  videoFile: Express.Multer.File | undefined,
  resourceFiles: Express.Multer.File[] = [],
  idempotencyKey: string | undefined,
  actor: TopicActor,
): Promise<TopicWithAssets> => {
  return withMetrics("topic.create", async () => {
    const allTempFiles = [...(videoFile ? [videoFile] : []), ...resourceFiles];
    const unqueuedFilePaths = new Set(allTempFiles.map((file) => file.path));

    let idempotencyFingerprint: string | undefined;

    const replayExisting = async (
      record: repo.TopicCreateIdempotencyRecord,
      fingerprint: string,
    ): Promise<TopicWithAssets> => {
      if (record.fingerprint !== fingerprint) {
        throw conflict(
          "This Idempotency-Key has already been used with a different topic payload.",
        );
      }

      const recovery = await resumeExistingTopicUploads(
        record.topic,
        data,
        videoFile,
        resourceFiles,
        unqueuedFilePaths,
      );

      if (recovery.videoFailed || recovery.failedResourceIds.length > 0) {
        throw serviceUnavailable(
          "The topic exists, but one or more uploads could not be queued. Retry the same request with the same Idempotency-Key.",
          {
            topicId: record.topic.id,
            videoFailed: recovery.videoFailed,
            failedResourceIds: recovery.failedResourceIds,
          },
        );
      }

      const refreshed = await repo.findTopicByCreateIdempotency(
        moduleId,
        actor.id,
        idempotencyKey!,
      );
      return refreshed?.topic ?? record.topic;
    };

    try {
      const module = await repo.findModuleForTopicWrite(moduleId);
      if (!module) {
        throw notFound("Module not found or associated course is archived");
      }
      assertCourseWriteAccess(actor, module.instructorId, "create");

      if (videoFile && data.contentType !== "VIDEO") {
        throw badRequest("Video uploads are only available for video topics");
      }
      if (videoFile) await validateUploadedVideoFile(videoFile);

      if (idempotencyKey) {
        if (
          idempotencyKey.length > 255 ||
          idempotencyKey.trim() !== idempotencyKey
        ) {
          throw badRequest(
            "Idempotency-Key must be 1–255 characters without surrounding whitespace",
          );
        }

        idempotencyFingerprint = await fingerprintTopicCreateRequest(
          data,
          videoFile,
          resourceFiles,
        );
        const existing = await repo.findTopicByCreateIdempotency(
          moduleId,
          actor.id,
          idempotencyKey,
        );
        if (existing) {
          return await replayExisting(existing, idempotencyFingerprint!);
        }
      }

      const topicId = crypto.randomUUID();
      const resolvedResources = await buildResolvedResourcesForCreate(
        topicId,
        data.resources ?? [],
        resourceFiles,
      );

      let topic: TopicWithAssets;

      try {
        topic = await repo.createTopic(
          moduleId,
          {
            title: data.title,
            contentType: data.contentType,
            contentBody: data.contentBody,
            contentUrl: data.contentUrl,
            position: data.position,
          },
          resolvedResources,
          idempotencyKey,
          topicId,
          idempotencyKey ? actor.id : undefined,
          idempotencyFingerprint,
        );
      } catch (error) {
        if (
          !idempotencyKey ||
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          error.code !== "P2002"
        ) {
          throw error;
        }

        const concurrent = await repo.findTopicByCreateIdempotency(
          moduleId,
          actor.id,
          idempotencyKey,
        );
        if (!concurrent) throw error;

        return await replayExisting(concurrent, idempotencyFingerprint!);
      }

      await invalidateTopicList(moduleId);

      if (videoFile) {
        try {
          await enqueueVideoProcessing({
            topicId: topic.id,
            filePath: videoFile.path,
            bunnyTitle: data.title,
          });
          unqueuedFilePaths.delete(videoFile.path);
        } catch (error) {
          await repo.recordVideoAssetFailure(
            topic.id,
            "Upload could not be queued. Please retry the same create request.",
          ).catch((dbError: unknown) =>
            logger.error("Failed to persist video enqueue failure", {
              topicId: topic.id,
              error: dbError instanceof Error ? dbError.message : String(dbError),
            }),
          );
          await cleanupTempFiles([videoFile]);
          unqueuedFilePaths.delete(videoFile.path);

          throw serviceUnavailable(
            "The topic was created, but its video upload could not be queued. Retry the same request with the same Idempotency-Key.",
            { topicId: topic.id, videoFailed: true },
          );
        }
      }

      const fileResources = resolvedResources.filter(
        (resource) => resource.type !== ResourceType.LINK,
      );

      if (fileResources.length > 0) {
        const jobs = buildResourceUploadJobs(fileResources, resourceFiles, topic.id);
        const failedResourceIds = await enqueueResourceUploads(jobs);

        // The queue helper owns staged-file cleanup for failed jobs; workers
        // own accepted files. The request must never unlink either category.
        for (const file of resourceFiles) {
          unqueuedFilePaths.delete(file.path);
        }

        if (failedResourceIds.length > 0) {
          throw serviceUnavailable(
            "The topic was created, but one or more resource uploads could not be queued. Retry the same request with the same Idempotency-Key.",
            { topicId: topic.id, failedResourceIds },
          );
        }
      }

      logger.info("Created topic and enqueued assets", {
        topicId: topic.id,
        resourceCount: resourceFiles.length,
      });

      return topic;
    } catch (error: unknown) {
      await cleanupTempFiles(
        allTempFiles.filter((file) => unqueuedFilePaths.has(file.path)),
      );
      logger.error("Failed to create topic", { moduleId, error });
      throw error;
    }
  });
};

// ─────────────────────────────────────────────────────────────────────────────
// UPDATE
// ─────────────────────────────────────────────────────────────────────────────

export const updateTopic = async (
  id: string,
  data: UpdateTopicInput,
  newResourceFiles: Express.Multer.File[] = [],
  actor: TopicActor,
): Promise<void> => {
  return withMetrics("topic.update", async () => {
    const unqueuedFilePaths = new Set(newResourceFiles.map((file) => file.path));

    try {
      const existing = await repo.findTopicForWrite(id);
      if (!existing) throw notFound("Topic not found");
      assertCourseWriteAccess(actor, existing.courseInstructorId, "update");

      if (data.resources === undefined && newResourceFiles.length > 0) {
        throw badRequest("Resource files provided without resource operations");
      }

      const resourceOps =
        data.resources !== undefined
          ? await buildResourceUpdateOps(id, data.resources, newResourceFiles)
          : undefined;

      const result = await repo.updateTopic(
        id,
        { title: data.title, position: data.position },
        resourceOps,
      );

      if (!result) throw notFound("Topic not found");

      await safeDeleteStorageKeys(
        result.deletedResources.map((resource) => resource.storageKey),
      );

      if (resourceOps) {
        const newFileOps = resourceOps.filter(
          (operation): operation is Extract<ResourceUpdateOp, { action: "ADD" }> =>
            operation.action === "ADD" &&
            operation.record.type !== ResourceType.LINK &&
            operation.record.status === ResourceStatus.QUEUED &&
            operation.record.storageKey !== null,
        );

        if (newFileOps.length > 0) {
          const jobs: ResourceUploadJob[] = newFileOps.map((operation, index) => ({
            resourceId: operation.record.id,
            topicId: id,
            storageKey: operation.record.storageKey!,
            filePath: newResourceFiles[index].path,
            mimeType: operation.record.mimeType ?? newResourceFiles[index].mimetype,
          }));

          const failedResourceIds = await enqueueResourceUploads(jobs);
          for (const file of newResourceFiles) unqueuedFilePaths.delete(file.path);

          if (failedResourceIds.length > 0) {
            throw serviceUnavailable(
              "The topic was updated, but one or more resource uploads could not be queued.",
              { topicId: id, failedResourceIds },
            );
          }
        }
      }

      await invalidateTopicList(result.moduleId);
    } catch (error: unknown) {
      await cleanupTempFiles(
        newResourceFiles.filter((file) => unqueuedFilePaths.has(file.path)),
      );
      throw error;
    }
  });
};

// ─────────────────────────────────────────────────────────────────────────────
// DELETE
// ─────────────────────────────────────────────────────────────────────────────

export const deleteTopic = async (id: string, actor: TopicActor): Promise<boolean> => {
  return withMetrics("topic.delete", async () => {
    const existing = await repo.findTopicForWrite(id);
    if (!existing) throw notFound("Topic not found");
    assertCourseWriteAccess(actor, existing.courseInstructorId, "delete");

    // Soft-deleted topics remain recoverable. Retain Bunny Storage and Stream
    // objects until the retention purge hard-deletes the database record.
    await repo.softDeleteTopic(id);
    await invalidateTopicList(existing.moduleId);

    logger.info("Soft-deleted topic; media retained for recovery", {
      topicId: id,
      moduleId: existing.moduleId,
    });

    return true;
  });
};

// ─────────────────────────────────────────────────────────────────────────────
// LIST
// ─────────────────────────────────────────────────────────────────────────────

export const listTopicsForModule = async (
  moduleId: string,
): Promise<TopicWithAssets[]> => {
  return withMetrics("topic.list", async () => {
    const cached = await getCachedTopicList(moduleId);
    if (cached !== null) {
      logger.debug("Topic list cache hit", { moduleId });
      return cached;
    }

    logger.debug("Topic list cache miss", { moduleId });
    const topics = await repo.listTopicsForModule(moduleId);
    await setCachedTopicList(moduleId, topics);
    return topics;
  });
};

// ─────────────────────────────────────────────────────────────────────────────
// BUNNY TUS UPLOAD CREDENTIALS
export const createTopicVideoUploadCredentials = async (
  topicId: string,
  userId: string,
  role: string | undefined,
  file: { fileName: string; mimeType: string; sizeBytes: number },
): Promise<{ videoId: string; libraryId: string; expirationTime: number; signature: string; endpoint: string }> => {
  return withMetrics("topic.video-upload-credentials", async () => {
    const supportedMimeTypes = new Set(["video/mp4", "video/webm", "video/quicktime"]);

    if (
      !file.fileName.trim() ||
      !file.mimeType.startsWith("video/") ||
      !supportedMimeTypes.has(file.mimeType.toLowerCase()) ||
      file.sizeBytes <= 0 ||
      file.sizeBytes > 2 * 1024 * 1024 * 1024
    ) {
      throw badRequest("Invalid video file metadata or file exceeds the 2 GB upload limit");
    }

    const topic = await repo.findTopicForWrite(topicId);
    if (!topic) throw notFound("Topic not found");
    if (topic.contentType !== "VIDEO") {
      throw badRequest("TUS uploads are only available for video topics");
    }

    const isAdmin = role === "admin" || role === "superadmin";
    const isOwner = role === "instructor" && topic.courseInstructorId === userId;
    if (!isAdmin && !isOwner) {
      throw forbidden("You do not have permission to upload videos to this course");
    }

    const { libraryId, apiKey } = getBunnyConfig();
    let videoId = await repo.findVideoAssetProviderId(topicId);

    if (videoId) {
      const existing = await BunnyClient.getVideo(videoId);
      if (!existing || existing.status !== 0) {
        throw badRequest("This topic already has an upload in progress or a completed video");
      }
    } else {
      const created = await BunnyClient.createVideo(topic.title);
      const claimed = await repo.claimVideoAssetProviderAssetId(topicId, created.guid);

      if (claimed) {
        videoId = created.guid;
      } else {
        await BunnyClient.deleteVideo(created.guid)
          .then((deleted) => {
            if (!deleted) {
              logger.warn("Bunny did not confirm deletion of losing video asset", {
                topicId,
                videoGuid: created.guid,
              });
            }
          })
          .catch((error: unknown) => {
            logger.warn("Failed to delete losing Bunny video asset after claim race", {
              topicId,
              videoGuid: created.guid,
              error: error instanceof Error ? error.message : String(error),
            });
          });

        videoId = await repo.findVideoAssetProviderId(topicId);
        if (!videoId) throw new Error("Could not claim Bunny video asset for this topic");

        const existing = await BunnyClient.getVideo(videoId);
        if (!existing || existing.status !== 0) {
          throw badRequest("This topic already has an upload in progress or a completed video");
        }
      }
    }

    const expirationTime = Math.floor(Date.now() / 1000) + 24 * 60 * 60;
    const signature = crypto
      .createHash("sha256")
      .update(`${libraryId}${apiKey}${expirationTime}${videoId}`)
      .digest("hex");

    await invalidateTopicList(topic.moduleId);

    return {
      videoId,
      libraryId,
      expirationTime,
      signature,
      endpoint: "https://video.bunnycdn.com/tusupload",
    };
  });
};

// SIGNED PLAYBACK
// ─────────────────────────────────────────────────────────────────────────────

export const generateSignedPlaybackUrl = async (
  topicId: string,
  userId?: string,
  _ip?: string,
): Promise<string> => {
  return withMetrics("topic.generate-signed-playback-url", async () => {
    if (!userId) throw forbidden("User must be logged in to access this topic");

    const topic = await repo.findTopicForPlayback(topicId);
    if (!topic || topic.deletedAt) throw notFound("Topic not found");

    if (
      !topic.videoAsset ||
      topic.videoAsset.status !== "READY" ||
      !topic.videoAsset.providerAssetId
    ) {
      throw notFound("Video not ready");
    }

    const hasAccess = await repo.checkEnrollmentAccess(userId, topic.courseId);
    if (!hasAccess) throw forbidden("User does not have access to this topic");

    const { libraryId, signingKey } = getBunnyConfig();
    const expires = Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SECONDS;
    const providerAssetId = topic.videoAsset.providerAssetId;
    const token = crypto
      .createHash("sha256")
      .update(`${signingKey}${providerAssetId}${expires}`)
      .digest("hex");

    return `https://iframe.mediadelivery.net/embed/${libraryId}/${providerAssetId}?token=${token}&expires=${expires}`;
  });
};

// ─────────────────────────────────────────────────────────────────────────────
// BUNNY WEBHOOK
// ─────────────────────────────────────────────────────────────────────────────

export const verifyBunnyWebhookSignature = (
  rawBody: Buffer,
  signature: string,
  version: string,
  algorithm: string,
): boolean => {
  if (version !== "v1" || algorithm !== "hmac-sha256") return false;

  const { readonlyApiKey } = getBunnyConfig();
  const expected = crypto
    .createHmac("sha256", readonlyApiKey)
    .update(rawBody)
    .digest("hex");

  if (
    typeof signature !== "string" ||
    signature.length !== expected.length ||
    !/^[0-9a-f]+$/i.test(signature)
  ) {
    return false;
  }

  return crypto.timingSafeEqual(
    Buffer.from(expected, "hex"),
    Buffer.from(signature.toLowerCase(), "hex"),
  );
};

async function markReadyAndFetchMetadata(
  topicId: string,
  videoGuid: string,
  refreshReadyMetadata = false,
): Promise<void> {
  const meta = await BunnyClient.getVideo(videoGuid);
  if (!meta) {
    logger.warn("Failed to fetch video metadata from Bunny", { videoGuid, topicId });
    throw new Error("Failed to fetch video metadata");
  }

  const { cdnHostname } = getBunnyConfig();
  const updated = await repo.markVideoAssetReady(
    topicId,
    {
      durationSeconds: meta.length ?? 0,
      fileSizeBytes: meta.storageSize ?? 0,
      width: meta.width ?? null,
      height: meta.height ?? null,
      thumbnailUrl: meta.thumbnailFileName
        ? `https://${cdnHostname}/${videoGuid}/${meta.thumbnailFileName}`
        : null,
    },
    refreshReadyMetadata,
  );

  if (updated) {
    logger.info("Video asset metadata synchronized", {
      videoGuid,
      topicId,
      refreshReadyMetadata,
    });
  }
}

export const handleBunnyWebhook = async (payload: {
  VideoGuid: string;
  Status: BunnyStatus;
  VideoLibraryId?: number;
}): Promise<void> => {
  return withMetrics("topic.handle-bunny-webhook", async () => {
    const { VideoGuid, Status, VideoLibraryId } = payload;
    if (!VideoGuid) return;

    const { libraryId } = getBunnyConfig();
    if (VideoLibraryId !== undefined && String(VideoLibraryId) !== libraryId) {
      logger.warn("Webhook VideoLibraryId mismatch — ignoring", { VideoLibraryId, VideoGuid });
      return;
    }

    const asset = await repo.findVideoAssetByProviderAssetId(VideoGuid);
    if (!asset) {
      logger.warn("Webhook for unknown providerAssetId — ignoring", { VideoGuid });
      return;
    }

    const moduleId = asset.topic.moduleId;

    // Status 3 marks encoding complete. Status 4 may carry improved rendition
    // metadata, so it refreshes the record even after the asset is READY.
    if (Status === 3 || Status === 4) {
      if (Status === 4 || asset.status !== "READY") {
        await markReadyAndFetchMetadata(asset.topicId, VideoGuid, Status === 4);
        await invalidateTopicList(moduleId);
      }
      return;
    }

    const nextStatus = BUNNY_STATUS_TO_VIDEO_STATUS[Status];
    if (!nextStatus) {
      logger.info("Informational Bunny webhook — no state change", {
        VideoGuid,
        topicId: asset.topicId,
        Status,
      });
      return;
    }

    if (VIDEO_STATUS_RANK[nextStatus] <= VIDEO_STATUS_RANK[asset.status]) return;

    const allowedFromStatuses = (
      Object.keys(VIDEO_STATUS_RANK) as VideoStatus[]
    ).filter((status) => VIDEO_STATUS_RANK[status] < VIDEO_STATUS_RANK[nextStatus]);

    const updated = await repo.updateVideoAssetStatusByTopicId(
      asset.topicId,
      nextStatus,
      allowedFromStatuses,
    );

    if (updated) await invalidateTopicList(moduleId);
  });
};
