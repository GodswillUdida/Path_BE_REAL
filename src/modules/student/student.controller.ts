// src/modules/student/student.controller.ts
import { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { requireActor } from '../../utils/requireActor';
import { sendSuccess } from '../../config/responseHelper';
import { studentService } from './student.service';

export const studentController = {
  getMe: asyncHandler(async (req: Request, res: Response) => {
    const actor = requireActor(req);
    const profile = await studentService.getMyProfile(actor.id);
    return sendSuccess(res, 200, 'Student profile retrieved', profile);
  }),

  register: asyncHandler(async (req: Request, res: Response) => {
    const actor = requireActor(req);
    const result = await studentService.registerStudent(actor.id, req.body);
    return sendSuccess(res, 201, 'Student registered', result.profile);
  }),

  list: asyncHandler(async (req: Request, res: Response) => {
    const { status, cohortId, search, cursorCreatedAt, cursorId, limit } = req.query as Record<
      string,
      string | undefined
    >;
    const result = await studentService.listStudents({
      status: status as any,
      cohortId,
      search,
      cursorCreatedAt: cursorCreatedAt ? new Date(cursorCreatedAt) : undefined,
      cursorId,
      limit: limit ? Number(limit) : 25,
    });
    return sendSuccess(res, 200, 'Students retrieved', result);
  }),

  getById: asyncHandler(async (req: Request, res: Response) => {
    const profile = await studentService.getById(req.params.id);
    return sendSuccess(res, 200, 'Student retrieved', profile);
  }),

  updateStatus: asyncHandler(async (req: Request, res: Response) => {
    const actor = requireActor(req);
    const updated = await studentService.updateStatus(
      actor.id,
      req.params.id as string,
      req.body.status,
      req.body.reason,
    );
    return sendSuccess(res, 200, 'Student status updated', updated);
  }),

  createImport: asyncHandler(async (req: Request, res: Response) => {
    const actor = requireActor(req);
    const batch = await studentService.createImportBatch(actor.id, req.body);
    return sendSuccess(res, 202, 'Student import queued', batch);
  }),

  getImportBatch: asyncHandler(async (req: Request, res: Response) => {
    const batch = await studentService.getImportBatch(req.params.batchId as string);
    return sendSuccess(res, 200, 'Import batch retrieved', batch);
  }),
};