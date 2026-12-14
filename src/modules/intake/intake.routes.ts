
import { Router } from "express";

import { authGuard } from "@/middleware/authGuard";
import { optionalAuth } from "@/middleware/optionalAuth";
import { roleGuard } from "@/middleware/roleGuard";
import { intakeRegisterLimiter } from "@/middleware/Ratelimiter.middleware";
import prisma from "@/lib/prisma";

import { createIntakeControllers } from "./intake.controller";
import {
  verifyPendingRegistrationController,
  resendPendingRegistrationController,
} from "./pending-registration.controller";

const router = Router();

const {
  registerApplicantController,
  listApplicantsController,
  getApplicantController,
  updateApplicantController,
  updateApplicantStatusController,
  deleteApplicantController,
  getStatsController,
} = createIntakeControllers(prisma);

// Anonymous applicants verify email before account/application creation.
// Authenticated applicants must have a verified email.
router.post(
  "/register",
  intakeRegisterLimiter,
  optionalAuth,
  registerApplicantController,
);

router.post(
  "/verify-registration",
  verifyPendingRegistrationController,
);

router.post(
  "/resend-registration-code",
  resendPendingRegistrationController,
);

// Pending application email verification.
router.post(
  "/verify-registration",
  intakeRegisterLimiter,
  verifyPendingRegistrationController,
);

router.post(
  "/resend-registration-code",
  intakeRegisterLimiter,
  resendPendingRegistrationController,
);

// Administrative applicant management.
router.get(
  "/stats",
  authGuard,
  roleGuard("admin", "superadmin"),
  getStatsController,
);

router.get(
  "/",
  authGuard,
  roleGuard("admin", "superadmin"),
  listApplicantsController,
);

router.get(
  "/:id",
  authGuard,
  roleGuard("admin", "superadmin"),
  getApplicantController,
);

router.put(
  "/:id",
  authGuard,
  roleGuard("admin", "superadmin"),
  updateApplicantController,
);

router.patch(
  "/:id/status",
  authGuard,
  roleGuard("admin", "superadmin"),
  updateApplicantStatusController,
);

router.delete(
  "/:id",
  authGuard,
  roleGuard("admin", "superadmin"),
  deleteApplicantController,
);

export default router;
