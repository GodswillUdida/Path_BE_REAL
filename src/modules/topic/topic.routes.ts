/**
 * topic.routes.ts
 *
 * Route map for the Topic domain.
 *
 * Mounting convention (recommended):
 *   app.use("/api/topics", topicRouter)          // list/create still need moduleId
 *   // OR split:
 *   app.use("/api/modules/:moduleId/topics", moduleScopedRouter)
 *   app.use("/api/topics", topicScopedRouter)
 *
 * This file assumes a single router mounted at `/api/topics` and uses
 * explicit path segments to avoid param collisions between moduleId and id.
 */

import { Router } from "express";
import * as ctrl from "./topic.controller";
import { authGuard } from "../../middleware/authGuard";
import { freshRoleGuard } from "@/middleware/freshRoleGuard";
import { createTopicRateLimiter } from "../../middleware/Ratelimiter.middleware";
import {
  enforceResourceSizeLimits,
  uploadTopicVideo,
} from "@/config/multer";

const router = Router({ mergeParams: true });
const staffWrite = freshRoleGuard("admin", "superadmin", "instructor");

// ─────────────────────────────────────────────────────────────────────────────
// Module-scoped reads / writes
// GET  /api/topics/module/:moduleId
// POST /api/topics/module/:moduleId
// ─────────────────────────────────────────────────────────────────────────────

router.post(
  "/:id/video-upload",
  createTopicRateLimiter,
  authGuard,
  staffWrite,
  ctrl.createVideoUploadCredentialsController,
);

router.get(
  "/module/:moduleId",
  ctrl.listTopicsController,
);

router.post(
  "/module/:moduleId",
  createTopicRateLimiter,
  authGuard,
  staffWrite,
  uploadTopicVideo,           // accepts video (legacy) and resourceFiles (0..n)
  enforceResourceSizeLimits,
  ctrl.createTopicController,
);

// ─────────────────────────────────────────────────────────────────────────────
// Topic-scoped reads / writes
// GET    /api/topics/:id/playback
// PATCH  /api/topics/:id
// DELETE /api/topics/:id
//
// Static segments (playback) are declared before bare :id write routes
// so Express does not treat "playback" as an id value.
// ─────────────────────────────────────────────────────────────────────────────

router.get(
  "/:id/playback",
  authGuard,
  ctrl.getPlaybackController,
);

router.patch(
  "/:id",
  authGuard,
  staffWrite,
  uploadTopicVideo,           // optional — controller tolerates missing files
  enforceResourceSizeLimits,
  ctrl.updateTopicController,
);

router.delete(
  "/:id",
  authGuard,
  staffWrite,
  ctrl.deleteTopicController,
);

export default router;