import { Router } from "express";
import { authGuard } from "@/middleware/authGuard";
import * as ctrl from "./notification.controller";

/**
 * Authenticated notification inbox.
 * Mount at /api/v1/notifications
 */
const router = Router();

router.use(authGuard);

router.get("/", ctrl.list);
router.get("/unread-count", ctrl.unreadCount);
router.post("/read-all", ctrl.markAllRead);
router.get("/:id", ctrl.getOne);
router.post("/:id/read", ctrl.markRead);

export default router;
