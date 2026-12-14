
import type { Request, Response } from "express";
import type { PrismaClient } from "@prisma/client";

import {
  registerApplicantService,
  getApplicantService,
  listApplicantsService,
  updateApplicantService,
  updateApplicantStatusService,
  deleteApplicantService,
  getStatsService,
} from "./intake.service";

import {
  createApplicantSchema,
  updateApplicantSchema,
  updateApplicantStatusSchema,
  listApplicantsQuerySchema,
} from "./intake.schema";

import { asyncHandler } from "@/utils/asyncHandler";
import type { AuthRequest } from "@/middleware/authGuard";

const isValidUUID = (id: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    id,
  );

export const createIntakeControllers = (
  prisma: PrismaClient,
  _emailQueue?: unknown,
) => ({
  registerApplicantController: asyncHandler(
    async (req: AuthRequest, res: Response) => {
      const validated = createApplicantSchema.parse(req.body);

      const sessionUserId =
        req.user?.id ?? req.user?.userId;

      const outcome = await registerApplicantService(
        prisma,
        validated,
        {
          sessionUserId,
          ipAddress: req.ip,
        },
      );

      if (outcome.kind === "pending_verification") {
        res.status(202).json({
          success: true,
          message:
            "Verification code sent. Verify your email to complete your application.",
          data: outcome.pending,
        });
        return;
      }

      res.status(201).json({
        success: true,
        message: "Applicant registered successfully",
        data: outcome.applicant,
      });
    },
  ),

  listApplicantsController: asyncHandler(
    async (req: Request, res: Response) => {
      const validated = listApplicantsQuerySchema.parse(
        req.query,
      );

      const result = await listApplicantsService(
        prisma,
        validated,
      );

      res.status(200).json({
        success: true,
        data: result.data,
        meta: {
          pagination: result.pagination,
        },
      });
    },
  ),

  getApplicantController: asyncHandler(
    async (req: Request, res: Response) => {
      const id = req.params.id as string;

      if (!isValidUUID(id)) {
        res.status(400).json({
          success: false,
          message: "Invalid applicant ID format",
        });
        return;
      }

      const applicant = await getApplicantService(
        prisma,
        id,
      );

      res.status(200).json({
        success: true,
        data: applicant,
      });
    },
  ),

  updateApplicantController: asyncHandler(
    async (req: Request, res: Response) => {
      const id = req.params.id as string;

      if (!isValidUUID(id)) {
        res.status(400).json({
          success: false,
          message: "Invalid applicant ID format",
        });
        return;
      }

      const validated = updateApplicantSchema.parse(
        req.body,
      );

      const updated = await updateApplicantService(
        prisma,
        id,
        validated,
      );

      res.status(200).json({
        success: true,
        message: "Applicant updated successfully",
        data: updated,
      });
    },
  ),

  updateApplicantStatusController: asyncHandler(
    async (req: AuthRequest, res: Response) => {
      const id = req.params.id as string;

      if (!isValidUUID(id)) {
        res.status(400).json({
          success: false,
          message: "Invalid applicant ID format",
        });
        return;
      }

      const validated = updateApplicantStatusSchema.parse(
        req.body,
      );

      const adminId =
        req.user?.id ?? req.user?.userId;

      if (!adminId) {
        res.status(401).json({
          success: false,
          message: "Unauthorized",
        });
        return;
      }

      const updated = await updateApplicantStatusService(
        prisma,
        id,
        validated.status,
        adminId,
      );

      res.status(200).json({
        success: true,
        message: "Applicant status updated successfully",
        data: updated,
      });
    },
  ),

  deleteApplicantController: asyncHandler(
    async (req: Request, res: Response) => {
      const id = req.params.id as string;

      if (!isValidUUID(id)) {
        res.status(400).json({
          success: false,
          message: "Invalid applicant ID format",
        });
        return;
      }

      await deleteApplicantService(prisma, id);

      res.status(200).json({
        success: true,
        message: "Applicant deleted successfully",
      });
    },
  ),

  getStatsController: asyncHandler(
    async (_req: Request, res: Response) => {
      const stats = await getStatsService(prisma);

      res.status(200).json({
        success: true,
        data: stats,
      });
    },
  ),
});
