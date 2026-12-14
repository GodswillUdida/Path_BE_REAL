
import type { Request, Response } from "express";
import { z } from "zod";

import { asyncHandler } from "@/utils/asyncHandler";
import {
  createSessionAndTokens,
} from "@/modules/auth/auth.service";
import {
  extractMeta,
  issueTokens,
} from "@/modules/auth/config";

import {
  verifyPendingRegistration,
  resendPendingRegistration,
} from "./pending-registration.service";

import prisma from "@/lib/prisma";

const verifySchema = z.object({
  pendingId: z.string().uuid(),
  code: z.string().regex(/^\\d{6}$/, "Code must be 6 digits"),
});

const resendSchema = z.object({
  pendingId: z.string().uuid(),
});

export const verifyPendingRegistrationController = asyncHandler(
  async (req: Request, res: Response) => {
    const input = verifySchema.parse(req.body);

    const result = await verifyPendingRegistration(
      prisma,
      input,
    );

    // Email ownership has now been verified and the account,
    // Applicant and StudentProfile have been created.
    const auth = await createSessionAndTokens(
      result.user,
      extractMeta(req),
      "credentials",
    );

    issueTokens(res, auth, 200, {
      message: "Email verified. Your application has been submitted successfully.",
      data: result.applicant,
    });
  },
);

export const resendPendingRegistrationController = asyncHandler(
  async (req: Request, res: Response) => {
    const input = resendSchema.parse(req.body);

    const result = await resendPendingRegistration(
      prisma,
      input.pendingId,
    );

    // Keep the response generic for unknown, expired and closed IDs.
    if (!result) {
      res.status(202).json({
        success: true,
        message:
          "If the registration is still active, a verification code will be sent when eligible.",
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "A new verification code has been sent.",
      data: result,
    });
  },
);
