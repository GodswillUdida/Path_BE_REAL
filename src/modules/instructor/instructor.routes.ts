import { Router } from "express";
import { authGuard } from "@/middleware/authGuard";
import { roleGuard } from "@/middleware/roleGuard";
import { freshRoleGuard } from "@/middleware/freshRoleGuard";
import * as controller from "./instructor.controller";
import * as announcementController from "@/modules/announcement/announcement.controller";
import * as liveSessionController from "@/modules/live-session/live-session.controller";
import * as attendanceController from "@/modules/attendance/attendance.controller";

const router = Router();
router.use(authGuard, roleGuard("instructor", "admin", "superadmin"));

router.get("/dashboard", controller.dashboard);
router.get("/profile", controller.getProfile);
router.patch("/profile", freshRoleGuard("instructor", "admin", "superadmin"), controller.updateProfile);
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
router.post("/sessions", freshRoleGuard("instructor", "admin", "superadmin"), liveSessionController.create);
router.patch("/sessions/:id", freshRoleGuard("instructor", "admin", "superadmin"), liveSessionController.update);
router.post("/sessions/:id/transition", freshRoleGuard("instructor", "admin", "superadmin"), liveSessionController.transition);

// Attendance operations reuse the existing attendance domain and ownership policy.
router.get("/sessions/:sessionId/attendance", attendanceController.listSession);
router.post("/sessions/:sessionId/attendance/roster", freshRoleGuard("instructor", "admin", "superadmin"), attendanceController.initRoster);
router.post("/sessions/:sessionId/attendance/qr", freshRoleGuard("instructor", "admin", "superadmin"), attendanceController.openQr);
router.post("/sessions/:sessionId/attendance/sheet", freshRoleGuard("instructor", "admin", "superadmin"), attendanceController.submitSheet);
router.post("/sessions/:sessionId/attendance/finalize", freshRoleGuard("instructor", "admin", "superadmin"), attendanceController.finalize);
router.post("/sessions/:sessionId/attendance/reconcile", freshRoleGuard("instructor", "admin", "superadmin"), attendanceController.reconcile);
router.post("/attendance/excuses/:id/review", freshRoleGuard("instructor", "admin", "superadmin"), attendanceController.reviewExcuse);
router.post("/attendance/corrections/:id/review", freshRoleGuard("instructor", "admin", "superadmin"), attendanceController.reviewCorrection);

// Reuse the existing announcement domain and its cohort-level authorization.
router.get("/announcements", announcementController.listAdmin);
router.post("/announcements", freshRoleGuard("instructor", "admin", "superadmin"), announcementController.create);
router.get("/announcements/:id", announcementController.getOne);
router.patch("/announcements/:id", freshRoleGuard("instructor", "admin", "superadmin"), announcementController.update);
router.post("/announcements/:id/publish", freshRoleGuard("instructor", "admin", "superadmin"), announcementController.publish);
router.post("/announcements/:id/unpublish", freshRoleGuard("instructor", "admin", "superadmin"), announcementController.unpublish);
router.post("/announcements/:id/archive", freshRoleGuard("instructor", "admin", "superadmin"), announcementController.archive);
router.delete("/announcements/:id", freshRoleGuard("instructor", "admin", "superadmin"), announcementController.remove);

export default router;
