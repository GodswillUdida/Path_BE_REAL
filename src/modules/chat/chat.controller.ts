import type { Request, Response } from "express";
import { asyncHandler } from "@/utils/asyncHandler";
import { requireActor } from "@/utils/requireActor";
import * as svc from "./chat.service";
import {
  createRoomSchema,
  sendMessageSchema,
  editMessageSchema,
  listMessagesQuerySchema,
  roomIdParamSchema,
  messageIdParamSchema,
  markReadSchema,
} from "./chat.schema";
import { z } from "zod";

const cohortIdParam = z.object({ cohortId: z.string().uuid() });

export const listRooms = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { cohortId } = cohortIdParam.parse(req.params);
  const data = await svc.listRoomsService(actor, cohortId);
  res.status(200).json({ success: true, data });
});

export const createRoom = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const input = createRoomSchema.parse(req.body);
  const data = await svc.createRoomService(actor, input);
  res.status(201).json({ success: true, data });
});

export const sendMessage = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { roomId } = roomIdParamSchema.parse(req.params);
  const input = sendMessageSchema.parse(req.body);
  const data = await svc.sendMessageService(actor, roomId, input);
  res.status(201).json({ success: true, data });
});

export const listMessages = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { roomId } = roomIdParamSchema.parse(req.params);
  const query = listMessagesQuerySchema.parse(req.query);
  const data = await svc.listMessagesService(actor, roomId, query);
  res.status(200).json({ success: true, data });
});

export const editMessage = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { messageId } = messageIdParamSchema.parse(req.params);
  const input = editMessageSchema.parse(req.body);
  const data = await svc.editMessageService(actor, messageId, input);
  res.status(200).json({ success: true, data });
});

export const deleteMessage = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { messageId } = messageIdParamSchema.parse(req.params);
  const data = await svc.deleteMessageService(actor, messageId);
  res.status(200).json({ success: true, data });
});

export const markRead = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { roomId } = roomIdParamSchema.parse(req.params);
  const body = markReadSchema.parse(req.body ?? {});
  const data = await svc.markReadService(actor, roomId, body.lastReadAt);
  res.status(200).json({ success: true, data });
});

export const getReadState = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { roomId } = roomIdParamSchema.parse(req.params);
  const data = await svc.getReadStateService(actor, roomId);
  res.status(200).json({ success: true, data });
});
