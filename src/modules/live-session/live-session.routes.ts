import { Router } from "express";
import { authGuard } from "@/middleware/authGuard";
import { roleGuard } from "@/middleware/roleGuard";
import { freshRoleGuard } from "@/middleware/freshRoleGuard";
import * as ctrl from "./live-session.controller";

const staffWrite = freshRoleGuard("admin", "superadmin", "instructor");
const staffRead = roleGuard("admin", "superadmin", "instructor");

export const liveSessionAdminRouter = Router();
liveSessionAdminRouter.use(authGuard);
liveSessionAdminRouter.get("/", staffRead, ctrl.list);
liveSessionAdminRouter.post("/", staffWrite, ctrl.create);
liveSessionAdminRouter.get("/:id", staffRead, ctrl.getOne);
liveSessionAdminRouter.patch("/:id", staffWrite, ctrl.update);
liveSessionAdminRouter.post("/:id/transition", staffWrite, ctrl.transition);

export const liveSessionMemberRouter = Router();
liveSessionMemberRouter.use(authGuard);
liveSessionMemberRouter.get("/", ctrl.list);
liveSessionMemberRouter.get("/:id", ctrl.getOne);
liveSessionMemberRouter.get("/:id/join", ctrl.join);

export default liveSessionAdminRouter;
