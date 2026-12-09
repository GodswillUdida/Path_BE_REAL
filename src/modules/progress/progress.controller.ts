import { Request, Response } from "express";
import * as progressService from "./progress.service";
import { asyncHandler } from "@/utils/asyncHandler";

export const upsertProgressController = asyncHandler(
  async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const { enrollmentId, topicId, watchedSeconds, completed, attemptId } = req.body;

    const progress = await progressService.upsertProgress(
      { enrollmentId, topicId, watchedSeconds, completed, attemptId },
      userId,
    );

    res.status(200).json({
      success: true,
      message: "Progress updated.",
      data: progress,
    });
  },
);

export const markTopicCompleteController = asyncHandler(
  async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const { enrollmentId, topicId } = req.params;
    const completed = req.body.completed !== false;
    const attemptId = req.body.attemptId as string | undefined;

    const progress = await progressService.markTopicComplete(
      enrollmentId as string,
      topicId as string,
      userId,
      completed,
      attemptId,
    );

    res.status(200).json({
      success: true,
      message: completed ? "Topic marked as complete." : "Topic marked as incomplete.",
      data: progress,
    });
  },
);

export const getEnrollmentProgressController = asyncHandler(
  async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const { enrollmentId } = req.params;
    const attemptId = typeof req.query.attemptId === "string" ? req.query.attemptId : undefined;

    const data = await progressService.getProgressByEnrollment(
      enrollmentId as string,
      userId,
      attemptId,
    );

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const getSingleProgressController = asyncHandler(
  async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const { enrollmentId, topicId } = req.params;

    const progress = await progressService.getSingleProgress(
      enrollmentId as string,
      topicId as string,
      userId,
    );

    res.status(200).json({
      success: true,
      data: progress ?? null,
      started: progress !== null,
    });
  },
);

export const resetProgressController = asyncHandler(
  async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const { enrollmentId } = req.params;

    const result = await progressService.resetEnrollmentProgress(
      enrollmentId as string,
      userId,
    );

    res.status(200).json({
      success: true,
      message: `Progress reset. ${result.deletedCount} record(s) deleted.`,
      data: result,
    });
  },
);

export const getProgressSummaryController = asyncHandler(
  async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const result = await progressService.getProgressSummary(userId);

    res.status(200).json({
      success: true,
      message: "Progress Summary Available",
      data: result,
    });
  },
);

export const getCourseProgressAdminController = asyncHandler(
  async (req: Request, res: Response) => {
    const { courseId } = req.params;
    const actor = req.user!;
    const data = await progressService.getCourseProgressAdmin(
      courseId as string,
      actor.id,
      actor.role,
    );

    res.status(200).json({
      success: true,
      count: data.length,
      data,
    });
  },
);
