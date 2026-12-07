import type { Request, Response } from "express";
import { asyncHandler } from "@/utils/asyncHandler";
import { requireActor } from "@/utils/requireActor";
import * as svc from "./live-session.service";
import {
  createLiveSessionSchema,
  updateLiveSessionSchema,
  listLiveSessionsQuerySchema,
  liveSessionIdParamSchema,
} from "./live-session.schema";
import { z } from "zod";
import type { LiveSessionStatus } from "@prisma/client";

const transitionSchema = z.object({
  status: z.enum(["LIVE", "ENDED", "CANCELLED"]),
  reason: z.string().trim().max(500).optional(),
});

export const create = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const input = createLiveSessionSchema.parse(req.body);
  const data = await svc.createLiveSessionService(actor, input);
  res.status(201).json({ success: true, data });
});

export const update = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = liveSessionIdParamSchema.parse(req.params);
  const input = updateLiveSessionSchema.parse(req.body);
  const data = await svc.updateLiveSessionService(actor, id, input);
  res.status(200).json({ success: true, data });
});

export const transition = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = liveSessionIdParamSchema.parse(req.params);
  const body = transitionSchema.parse(req.body);
  const data = await svc.transitionLiveSessionService(
    actor,
    id,
    body.status as LiveSessionStatus,
    body.reason,
  );
  res.status(200).json({ success: true, data });
});

export const getOne = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = liveSessionIdParamSchema.parse(req.params);
  const data = await svc.getLiveSessionService(actor, id);
  res.status(200).json({ success: true, data });
});

export const join = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = liveSessionIdParamSchema.parse(req.params);
  const data = await svc.getJoinDetailsService(actor, id);
  res.status(200).json({ success: true, data });
});

export const list = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const query = listLiveSessionsQuerySchema.parse(req.query);
  const result = await svc.listLiveSessionsService(actor, query);
  res.status(200).json({ success: true, data: result.data, meta: result.meta });
});
