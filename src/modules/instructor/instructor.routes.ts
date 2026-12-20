import { Router } from "express";
import { authGuard } from "@/middleware/authGuard";
import { freshRoleGuard } from "@/middleware/freshRoleGuard";
import * as controller from "./instructor.controller";
import * as announcementController from "@/modules/announcement/announcement.controller";
import * as liveSessionController from "@/modules/live-session/live-session.controller";
import * as attendanceController from "@/modules/attendance/attendance.controller";

const router = Router();
router.use(authGuard, freshRoleGuard("instructor", "admin", "superadmin"));

router.get("/dashboard", controller.dashboard);
router.get("/profile", controller.getProfile);
router.patch("/profile", controller.updateProfile);
router.get("/assignments", controller.assignments);
router.get("/courses", controller.courses);
router.get("/courses/:id/students", controller.courseStudents);
router.get("/courses/:id", controller.course);
router.get("/cohorts", controller.cohorts);
router.get("/cohorts/:id/students", controller.cohortStudents);
router.get("/cohorts/:id", controller.cohort);
router.get("/students/:studentId", controller.student);
router.get("/sessions", controller.sessions);
router.get("/sessions/:id", controller.session);
router.post("/sessions", liveSessionController.create);
router.patch("/sessions/:id", liveSessionController.update);
router.post("/sessions/:id/transition", liveSessionController.transition);

// Attendance operations reuse the existing attendance domain and ownership policy.
router.get("/sessions/:sessionId/attendance", attendanceController.listSession);
router.post("/sessions/:sessionId/attendance/roster", attendanceController.initRoster);
router.post("/sessions/:sessionId/attendance/qr", attendanceController.openQr);
router.post("/sessions/:sessionId/attendance/sheet", attendanceController.submitSheet);
router.post("/sessions/:sessionId/attendance/finalize", attendanceController.finalize);
router.post("/sessions/:sessionId/attendance/reconcile", attendanceController.reconcile);
router.post("/attendance/excuses/:id/review", attendanceController.reviewExcuse);
router.post("/attendance/corrections/:id/review", attendanceController.reviewCorrection);

// Reuse the existing announcement domain and its cohort-level authorization.
router.get("/announcements", announcementController.listAdmin);
router.post("/announcements", announcementController.create);
router.get("/announcements/:id", announcementController.getOne);
router.patch("/announcements/:id", announcementController.update);
router.post("/announcements/:id/publish", announcementController.publish);
router.post("/announcements/:id/unpublish", announcementController.unpublish);
router.post("/announcements/:id/archive", announcementController.archive);
router.delete("/announcements/:id", announcementController.remove);

export default router;
