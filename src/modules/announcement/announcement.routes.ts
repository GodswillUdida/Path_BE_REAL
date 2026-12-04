import { Router } from "express";
import { authGuard } from "@/middleware/authGuard";
import { roleGuard } from "@/middleware/roleGuard";
import { freshRoleGuard } from "@/middleware/freshRoleGuard";
import * as ctrl from "./announcement.controller";

const staffWrite = freshRoleGuard("admin", "superadmin", "instructor");
const staffRead = roleGuard("admin", "superadmin", "instructor");

export const announcementAdminRouter = Router();
announcementAdminRouter.use(authGuard);

announcementAdminRouter.get("/", staffRead, ctrl.listAdmin);
announcementAdminRouter.post("/", staffWrite, ctrl.create);
announcementAdminRouter.get("/:id", staffRead, ctrl.getOne);
announcementAdminRouter.patch("/:id", staffWrite, ctrl.update);
announcementAdminRouter.post("/:id/publish", staffWrite, ctrl.publish);
announcementAdminRouter.post("/:id/unpublish", staffWrite, ctrl.unpublish);
announcementAdminRouter.post("/:id/archive", staffWrite, ctrl.archive);
announcementAdminRouter.delete("/:id", staffWrite, ctrl.remove);

export const cohortAnnouncementRouter = Router({ mergeParams: true });
cohortAnnouncementRouter.get("/", authGuard, ctrl.listForCohort);
cohortAnnouncementRouter.get("/:id", authGuard, ctrl.getForCohort);

export const announcementStudentRouter = Router();
announcementStudentRouter.use(authGuard);
announcementStudentRouter.get("/", ctrl.listMine);
announcementStudentRouter.get("/:id", ctrl.getMineOne);

export default announcementAdminRouter;
