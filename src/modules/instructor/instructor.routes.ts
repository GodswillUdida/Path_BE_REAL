import { Router } from "express";
import { authGuard } from "@/middleware/authGuard";
import { roleGuard } from "@/middleware/roleGuard";
import { freshRoleGuard } from "@/middleware/freshRoleGuard";
import * as controller from "./instructor.controller";

const router = Router();
router.use(authGuard, roleGuard("instructor"));

router.get("/dashboard", controller.dashboard);
router.get("/profile", controller.getProfile);
router.patch("/profile", freshRoleGuard("instructor"), controller.updateProfile);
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

export default router;
