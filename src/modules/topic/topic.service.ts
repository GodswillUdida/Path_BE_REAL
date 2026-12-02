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
import crypto from "crypto";
import { ResourceStatus, ResourceType } from "@prisma/client";
import type { VideoStatus } from "@prisma/client";

import { badRequest, forbidden, notFound } from "../../utils/errors";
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
import { enqueueVideoProcessing } from "./topic.queue";
import {
  enqueueResourceUploads,
  type ResourceUploadJob,
} from "./resource.queue";
import {
  getCachedTopicList,
  invalidateTopicList,
  setCachedTopicList,
} from "./topic.cache";
import { getBunnyConfig } from "@/config/bunny.config";
import prisma from "@/lib/prisma";
import { requireTopicCourseAccess } from "./topic.access";

// const bunny  = createBunnyClient({
//   config: getBunnyConfig(),
//   logger
// })

// ─────────────────────────────────────────────────────────────────────────────
const LIBRARY_ID = process.env.BUNNY_STREAM_LIBRARY_ID!;
const SIGNING_KEY = process.env.BUNNY_STREAM_SIGNING_KEY!;
const SIGNED_URL_TTL_SECONDS = 10 * 60;
const READONLY_API_KEY = process.env.BUNNY_STREAM_READONLY_API_KEY!;

type BunnyStatus = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

const STATUS_MAP: Partial<Record<BunnyStatus, VideoStatus>> = {
  0: "QUEUED",
  1: "PROCESSING",
  2: "PROCESSING",
  5: "FAILED",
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

/**
 * Builds ResolvedResourceRecord[] for create.
 * - Pre-generates UUIDs so storageKeys are deterministic.
 * - LINK  → status READY, storageKey null
 * - FILE  → status QUEUED, storageKey computed immediately
 */
function buildResolvedResourcesForCreate(
  topicId: string,
  entries: TopicResourceCreateEntry[],
  files: Express.Multer.File[],
): ResolvedResourceRecord[] {
  const fileEntries = entries.filter(
    (
      e,
    ): e is Extract<
      TopicResourceCreateEntry,
      { type: Exclude<ResourceType, "LINK"> }
    > => e.type !== "LINK",
  );

  if (fileEntries.length !== files.length) {
    throw badRequest(
      `Resource correlation error: expected ${fileEntries.length} files, received ${files.length}`,
    );
  }

  let fileIdx = 0;

  return entries.map((entry): ResolvedResourceRecord => {
    const id = crypto.randomUUID();

    if (entry.type === "LINK") {
      return {
        id,
        type: ResourceType.LINK,
        title: entry.title,
        storageKey: null,
        url: entry.url,
        mimeType: null,
        sizeBytes: null,
        status: ResourceStatus.READY,
      };
    }

    const file = files[fileIdx++];
    const safeName = sanitizeFileName(file.originalname);
    const storageKey = generateResourceStorageKey(topicId, id, safeName);

    return {
      id,
      type: entry.type as ResourceType,
      title: entry.title,
      storageKey,
      url: null,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      status: ResourceStatus.QUEUED,
    };
  });
}

/**
 * Converts Zod update entries + newly uploaded files into ResourceUpdateOp[].
 * ADD file entries are correlated by order to the multipart files.
 */
function buildResourceUpdateOps(
  topicId: string,
  entries: TopicResourceUpdateEntry[],
  newFiles: Express.Multer.File[],
): ResourceUpdateOp[] {
  const addFileEntries = entries.filter(
    (
      e,
    ): e is Extract<
      TopicResourceUpdateEntry,
      { action: "ADD"; type: Exclude<ResourceType, "LINK"> }
    > => e.action === "ADD" && e.type !== "LINK",
  );

  if (addFileEntries.length !== newFiles.length) {
    throw badRequest(
      `Resource correlation error: expected ${addFileEntries.length} new files, received ${newFiles.length}`,
    );
  }

  let fileIdx = 0;

  return entries.map((entry): ResourceUpdateOp => {
    if (entry.action === "KEEP") {
      return { action: "KEEP", id: entry.id };
    }
    if (entry.action === "REMOVE") {
      return { action: "REMOVE", id: entry.id };
    }
    // ADD
    const id = crypto.randomUUID();
    if (entry.type === "LINK") {
      return {
        action: "ADD",
        id,
        type: ResourceType.LINK,
        title: entry.title,
        storageKey: null,
        url: entry.url,
        mimeType: null,
        sizeBytes: null,
        status: ResourceStatus.READY,
      };
    }
    const file = newFiles[fileIdx++];
    const safeName = sanitizeFileName(file.originalname);
    const storageKey = generateResourceStorageKey(topicId, id, safeName);
    return {
      action: "ADD",
      id,
      type: entry.type as ResourceType,
      title: entry.title,
      storageKey,
      url: null,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      status: ResourceStatus.QUEUED,
    };
  });
}

// NOTE: remaining body continues from reviewed implementation — truncated in this call for size; will complete in follow-up if needed.
