// src/modules/student/student.controller.ts
import { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { requireActor } from '../../utils/requireActor';
import { studentService } from './student.service';
import {
  createImportBatchSchema,
  importBatchParamsSchema,
  listStudentsQuerySchema,
  registerStudentSchema,
  updateStudentStatusSchema,
} from './student.schema';

export const studentController = {
  getMe: asyncHandler(async (req: Request, res: Response) => {
    const actor = requireActor(req);
    const profile = await studentService.getMyProfile(actor.id);
    return res.status(200).json({ success: true, message: 'Student profile retrieved', data: profile });
  }),

  register: asyncHandler(async (req: Request, res: Response) => {
    const actor = requireActor(req);
    const { body } = registerStudentSchema.parse({ body: req.body });
    const result = await studentService.registerStudent(actor.id, body);
    return res.status(201).json({ success: true, message: 'Student registered', data: result.profile });
  }),

  list: asyncHandler(async (req: Request, res: Response) => {
    const { status, cohortId, search, cursorCreatedAt, cursorId, limit } =
      listStudentsQuerySchema.parse({ query: req.query }).query;
    const result = await studentService.listStudents({
      status: status as any,
      cohortId,
      search,
      cursorCreatedAt: cursorCreatedAt ? new Date(cursorCreatedAt) : undefined,
      cursorId,
      limit: limit ? Number(limit) : 25,
    });
    return res.status(200).json({ success: true, message: 'Students retrieved', data: result });
  }),

  getById: asyncHandler(async (req: Request, res: Response) => {
    const profile = await studentService.getById(req.params.id as string);
    return res.status(200).json({ success: true, message: 'Student retrieved', data: profile });
  }),

  updateStatus: asyncHandler(async (req: Request, res: Response) => {
    const actor = requireActor(req);
    const { params, body } = updateStudentStatusSchema.parse({ params: req.params, body: req.body });
    const updated = await studentService.updateStatus(actor.id, params.id, body.status, body.reason);
    return res.status(200).json({ success: true, message: 'Student status updated', data: updated });
  }),

  createImport: asyncHandler(async (req: Request, res: Response) => {
    const actor = requireActor(req);
    const { body } = createImportBatchSchema.parse({ body: req.body });
    const batch = await studentService.createImportBatch(actor.id, body);
    return res.status(202).json({ success: true, message: 'Student import queued', data: batch });
  }),

  getImportBatch: asyncHandler(async (req: Request, res: Response) => {
    const { params } = importBatchParamsSchema.parse({ params: req.params });
    const batch = await studentService.getImportBatch(params.batchId);
    return res.status(200).json({ success: true, message: 'Import batch retrieved', data: batch });
  }),
};