import { Router } from "express";
import { authGuard } from "@/middleware/authGuard";
import { roleGuard } from "@/middleware/roleGuard";
import { freshRoleGuard } from "@/middleware/freshRoleGuard";
import * as ctrl from "./attendance.controller";

const staffWrite = freshRoleGuard("admin", "superadmin", "instructor");
const adminWrite = freshRoleGuard("admin", "superadmin");
const staffRead = roleGuard("admin", "superadmin", "instructor");

export const attendanceStudentRouter = Router();
attendanceStudentRouter.use(authGuard);
attendanceStudentRouter.get("/me", ctrl.listMine);
attendanceStudentRouter.get("/sessions/:sessionId/me", ctrl.getMineForSession);
attendanceStudentRouter.post("/check-in", ctrl.checkIn);
attendanceStudentRouter.post("/check-out", ctrl.checkOut);
attendanceStudentRouter.post("/excuses", ctrl.submitExcuse);
attendanceStudentRouter.post("/corrections", ctrl.submitCorrection);

export const attendanceAdminRouter = Router();
attendanceAdminRouter.use(authGuard);
attendanceAdminRouter.post(
  "/sessions/:sessionId/roster",
  staffWrite,
  ctrl.initRoster,
);
attendanceAdminRouter.post(
  "/sessions/:sessionId/qr",
  staffWrite,
  ctrl.openQr,
);
attendanceAdminRouter.post(
  "/sessions/:sessionId/sheet",
  staffWrite,
  ctrl.submitSheet,
);
attendanceAdminRouter.get(
  "/sessions/:sessionId",
  staffRead,
  ctrl.listSession,
);
attendanceAdminRouter.post(
  "/sessions/:sessionId/finalize",
  staffWrite,
  ctrl.finalize,
);
attendanceAdminRouter.post(
  "/sessions/:sessionId/reconcile",
  staffWrite,
  ctrl.reconcile,
);
attendanceAdminRouter.post(
  "/excuses/:id/review",
  adminWrite,
  ctrl.reviewExcuse,
);
attendanceAdminRouter.post(
  "/corrections/:id/review",
  adminWrite,
  ctrl.reviewCorrection,
);

export default attendanceStudentRouter;
