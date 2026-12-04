import { Router } from "express";
import { authGuard } from "@/middleware/authGuard";
import * as ctrl from "./community.controller";

/**
 * Authenticated community discovery and access checks.
 * Mount at /api/v1/community
 */
const router = Router();

router.use(authGuard);

router.get("/me", ctrl.listMyCommunities);
router.get("/cohorts/:cohortId/access", ctrl.checkCohortAccess);
router.get("/cohorts/:cohortId/membership", ctrl.getMembership);

export default router;
