import type { Request, Response } from "express";
import { asyncHandler } from "@/utils/asyncHandler";
import { requireActor } from "@/utils/requireActor";
import * as svc from "./community.service";
import { cohortIdParamSchema } from "./community.schema";

export const listMyCommunities = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const data = await svc.listMyCommunities(actor.id);
  res.status(200).json({ success: true, data });
});

export const checkCohortAccess = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { cohortId } = cohortIdParamSchema.parse(req.params);
  const decision = await svc.checkAccess(actor, cohortId, "PARTICIPATE");
  res.status(200).json({ success: true, data: decision });
});

export const getMembership = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const { cohortId } = cohortIdParamSchema.parse(req.params);
  const decision = await svc.checkAccess(actor, cohortId, "READ");
  if (!decision.allowed && actor.role !== "admin" && actor.role !== "superadmin") {
    const own = await svc.getMembership(cohortId, actor.id);
    res.status(200).json({ success: true, data: own });
    return;
  }
  const targetUserId =
    typeof req.query.userId === "string" ? req.query.userId : actor.id;
  const data = await svc.getMembership(cohortId, targetUserId);
  res.status(200).json({ success: true, data });
});
