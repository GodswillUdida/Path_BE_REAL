import type { Request, Response } from "express";
import { asyncHandler } from "@/utils/asyncHandler";
import { requireActor } from "@/utils/requireActor";
import * as service from "./instructor.service";
import {
  idParamSchema, listQuerySchema, listCohortStudentsQuerySchema,
  listSessionsQuerySchema, studentIdParamSchema, updateProfileSchema,
} from "./instructor.schema";

export const dashboard = asyncHandler(async (req: Request, res: Response) => {
  const data = await service.getDashboard(requireActor(req));
  res.status(200).json({ success: true, data });
});

export const getProfile = asyncHandler(async (req: Request, res: Response) => {
  const data = await service.getProfile(requireActor(req));
  res.status(200).json({ success: true, data });
});

export const updateProfile = asyncHandler(async (req: Request, res: Response) => {
  const data = await service.updateProfile(requireActor(req), updateProfileSchema.parse(req.body));
  res.status(200).json({ success: true, data });
});

export const assignments = asyncHandler(async (req: Request, res: Response) => {
  const data = await service.getAssignments(requireActor(req));
  res.status(200).json({ success: true, data });
});

export const courses = asyncHandler(async (req: Request, res: Response) => {
  const result = await service.listCourses(requireActor(req), listQuerySchema.parse(req.query));
  res.status(200).json({ success: true, data: result.data, meta: result.meta });
});

export const course = asyncHandler(async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const data = await service.getCourse(requireActor(req), id);
  res.status(200).json({ success: true, data });
});

export const courseStudents = asyncHandler(async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const result = await service.listCourseStudents(requireActor(req), id, listQuerySchema.parse(req.query));
  res.status(200).json({ success: true, data: result.data, meta: result.meta });
});

export const cohorts = asyncHandler(async (req: Request, res: Response) => {
  const result = await service.listCohorts(requireActor(req), listQuerySchema.parse(req.query));
  res.status(200).json({ success: true, data: result.data, meta: result.meta });
});

export const cohort = asyncHandler(async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const data = await service.getCohort(requireActor(req), id);
  res.status(200).json({ success: true, data });
});

export const cohortStudents = asyncHandler(async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const result = await service.listCohortStudents(requireActor(req), id, listCohortStudentsQuerySchema.parse(req.query));
  res.status(200).json({ success: true, data: result.data, meta: result.meta });
});

export const student = asyncHandler(async (req: Request, res: Response) => {
  const { studentId } = studentIdParamSchema.parse(req.params);
  const data = await service.getStudent(requireActor(req), studentId);
  res.status(200).json({ success: true, data });
});

export const session = asyncHandler(async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const data = await service.getSession(requireActor(req), id);
  res.status(200).json({ success: true, data });
});

export const sessions = asyncHandler(async (req: Request, res: Response) => {
  const result = await service.listSessions(requireActor(req), listSessionsQuerySchema.parse(req.query));
  res.status(200).json({ success: true, data: result.data, meta: result.meta });
});
