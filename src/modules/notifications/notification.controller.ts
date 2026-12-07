import type { Request, Response } from "express";
import { asyncHandler } from "@/utils/asyncHandler";
import { requireActor } from "@/utils/requireActor";
import * as svc from "./notification.service";
import {
  listNotificationsQuerySchema,
  notificationIdParamSchema,
} from "./notification.schema";

export const list = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const query = listNotificationsQuerySchema.parse(req.query);
  const result = await svc.listNotifications(actor.id, query);
  res.status(200).json({ success: true, data: result.data, meta: result.meta });
});

export const getOne = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = notificationIdParamSchema.parse(req.params);
  const data = await svc.getNotification(actor.id, id);
  res.status(200).json({ success: true, data });
});

export const markRead = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = notificationIdParamSchema.parse(req.params);
  const data = await svc.markNotificationRead(actor.id, id);
  res.status(200).json({ success: true, data });
});

export const markAllRead = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const data = await svc.markAllNotificationsRead(actor.id);
  res.status(200).json({ success: true, data });
});

export const unreadCount = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const data = await svc.getUnreadCount(actor.id);
  res.status(200).json({ success: true, data });
});
