import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import { requireActor } from "../../utils/requireActor";
import { grantEnrollmentService } from "./enrollment.grant.service";
import {
  suspendEnrollmentService,
  restoreEnrollmentService,
  revokeEnrollmentService,
} from "./enrollment.lifecycle.service";
import {
  GrantEnrollmentSchema,
  IdempotencyKeyHeaderSchema,
  SuspendEnrollmentSchema,
  RestoreEnrollmentSchema,
  RevokeEnrollmentSchema,
} from "./enrollment.schema";

export const grantEnrollment = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const key = IdempotencyKeyHeaderSchema.parse(req.header("idempotency-key"));
  const input = GrantEnrollmentSchema.parse(req.body);
  const result = await grantEnrollmentService(actor, input, key);
  res.status(result.isNew ? 201 : 200).json({ success: true, data: result });
});

export const suspendEnrollment = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const input = SuspendEnrollmentSchema.parse(req.body);
  const result = await suspendEnrollmentService(actor, input);
  res.status(200).json({ success: true, data: result });
});

export const restoreEnrollment = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const input = RestoreEnrollmentSchema.parse(req.body);
  const result = await restoreEnrollmentService(actor, input);
  res.status(200).json({ success: true, data: result });
});

export const revokeEnrollment = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const input = RevokeEnrollmentSchema.parse(req.body);
  const result = await revokeEnrollmentService(actor, input);
  res.status(200).json({ success: true, data: result });
});
