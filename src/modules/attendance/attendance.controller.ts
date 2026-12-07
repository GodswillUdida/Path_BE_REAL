import type { Request, Response } from "express";
import { asyncHandler } from "@/utils/asyncHandler";
import { requireActor } from "@/utils/requireActor";
import * as svc from "./attendance.service";
import {
  sessionIdParam,
  requestIdParam,
  manualSheetSchema,
  qrTokenSchema,
  excuseSchema,
  reviewExcuseSchema,
  correctionSchema,
  reviewCorrectionSchema,
  listMineQuery,
} from "./attendance.schema";

export const initRoster = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const { sessionId } = sessionIdParam.parse(req.params);
  const data = await svc.initializeRoster(actor, sessionId);
  res.status(200).json({ success: true, data });
});

export const openQr = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const { sessionId } = sessionIdParam.parse(req.params);
  const data = await svc.openQrCheckIn(actor, sessionId);
  res.status(201).json({ success: true, data });
});

export const checkIn = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const { token } = qrTokenSchema.parse(req.body);
  const data = await svc.qrCheckIn(actor, token);
  res.status(200).json({ success: true, data });
});

export const checkOut = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const { token } = qrTokenSchema.parse(req.body);
  const data = await svc.qrCheckOut(actor, token);
  res.status(200).json({ success: true, data });
});

export const submitSheet = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const { sessionId } = sessionIdParam.parse(req.params);
  const body = manualSheetSchema.parse(req.body);
  const data = await svc.submitManualSheet(actor, sessionId, body.entries);
  res.status(200).json({ success: true, data });
});

export const listSession = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const { sessionId } = sessionIdParam.parse(req.params);
  const result = await svc.getSessionAttendance(actor, sessionId);
  res.status(200).json({ success: true, data: result.data, meta: result.meta });
});

export const listMine = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const q = listMineQuery.parse(req.query);
  const result = await svc.getMyAttendance(actor, q.page, q.limit);
  res.status(200).json({ success: true, data: result.data, meta: result.meta });
});

export const getMineForSession = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const { sessionId } = sessionIdParam.parse(req.params);
  const data = await svc.getOwnSessionAttendance(actor, sessionId);
  res.status(200).json({ success: true, data });
});

export const submitExcuse = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const input = excuseSchema.parse(req.body);
  const data = await svc.submitExcuse(actor, input);
  res.status(201).json({ success: true, data });
});

export const reviewExcuse = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const { id } = requestIdParam.parse(req.params);
  const body = reviewExcuseSchema.parse(req.body);
  const data = await svc.reviewExcuse(actor, id, body.decision, body.reason);
  res.status(200).json({ success: true, data });
});

export const submitCorrection = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const input = correctionSchema.parse(req.body);
  const data = await svc.submitCorrection(
    actor,
    input.attendanceId,
    input.explanation,
    input.evidenceUrl,
  );
  res.status(201).json({ success: true, data });
});

export const reviewCorrection = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const { id } = requestIdParam.parse(req.params);
  const body = reviewCorrectionSchema.parse(req.body);
  const data = await svc.reviewCorrection(
    actor,
    id,
    body.decision,
    body.newOutcome,
    body.reason,
  );
  res.status(200).json({ success: true, data });
});

export const finalize = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const { sessionId } = sessionIdParam.parse(req.params);
  const data = await svc.finalizeSessionAttendance(actor, sessionId);
  res.status(200).json({ success: true, data });
});

export const reconcile = asyncHandler(async (req, res) => {
  const actor = requireActor(req);
  const { sessionId } = sessionIdParam.parse(req.params);
  const data = await svc.reconcileSession(actor, sessionId);
  res.status(200).json({ success: true, data });
});
