import type { Request, Response } from "express";
import { asyncHandler } from "@/utils/asyncHandler";
import { requireActor } from "@/utils/requireActor";
import * as svc from "./announcement.service";
import {
  createAnnouncementSchema,
  updateAnnouncementSchema,
  listAnnouncementsQuerySchema,
  announcementIdParamSchema,
  cohortAnnouncementsQuerySchema,
} from "./announcement.schema";
import { z } from "zod";

const cohortIdParam = z.object({ cohortId: z.string().uuid() });

export const create = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const input = createAnnouncementSchema.parse(req.body);
  const data = await svc.createAnnouncementService(actor, input);
  res.status(201).json({ success: true, data });
});

export const update = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = announcementIdParamSchema.parse(req.params);
  const input = updateAnnouncementSchema.parse(req.body);
  const data = await svc.updateAnnouncementService(actor, id, input);
  res.status(200).json({ success: true, data });
});

export const publish = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = announcementIdParamSchema.parse(req.params);
  const data = await svc.publishAnnouncementService(actor, id);
  res.status(200).json({ success: true, data });
});

export const unpublish = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = announcementIdParamSchema.parse(req.params);
  const data = await svc.unpublishAnnouncementService(actor, id);
  res.status(200).json({ success: true, data });
});

export const archive = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = announcementIdParamSchema.parse(req.params);
  const data = await svc.archiveAnnouncementService(actor, id);
  res.status(200).json({ success: true, data });
});

export const remove = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = announcementIdParamSchema.parse(req.params);
  const data = await svc.deleteAnnouncementService(actor, id);
  res.status(200).json({ success: true, data });
});

export const getOne = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = announcementIdParamSchema.parse(req.params);
  const data = await svc.getAnnouncementService(actor, id);
  res.status(200).json({ success: true, data });
});

export const listAdmin = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const query = listAnnouncementsQuerySchema.parse(req.query);
  const result = await svc.listAnnouncementsAdminService(actor, query);
  res.status(200).json({ success: true, data: result.data, meta: result.meta });
});

export const listForCohort = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { cohortId } = cohortIdParam.parse(req.params);
  const query = cohortAnnouncementsQuerySchema.parse(req.query);
  const result = await svc.listCohortAnnouncementsService(
    actor,
    cohortId,
    query.page,
    query.limit,
  );
  res.status(200).json({ success: true, data: result.data, meta: result.meta });
});

export const getForCohort = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { cohortId } = cohortIdParam.parse(req.params);
  const { id } = announcementIdParamSchema.parse(req.params);
  const data = await svc.getAnnouncementService(actor, id, {
    expectedCohortId: cohortId,
  });
  res.status(200).json({ success: true, data });
});

export const listMine = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const query = cohortAnnouncementsQuerySchema.parse(req.query);
  const result = await svc.listMyAnnouncementsService(
    actor,
    query.page,
    query.limit,
  );
  res.status(200).json({ success: true, data: result.data, meta: result.meta });
});

export const getMineOne = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { id } = announcementIdParamSchema.parse(req.params);
  const data = await svc.getAnnouncementService(actor, id);
  res.status(200).json({ success: true, data });
});
