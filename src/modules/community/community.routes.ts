import { Router } from "express";
import { authGuard } from "@/middleware/authGuard";
import * as ctrl from "./community.controller";

const router = Router();
router.use(authGuard);

router.get("/me", ctrl.listMine);
router.get("/cohorts/:cohortId/access", ctrl.getAccess);

export default router;
