import { Router } from "express";
import { authGuard } from "@/middleware/authGuard";
import { freshRoleGuard } from "@/middleware/freshRoleGuard";
import * as ctrl from "./chat.controller";

export const cohortChatRouter = Router({ mergeParams: true });
cohortChatRouter.use(authGuard);
cohortChatRouter.get("/rooms", ctrl.listRooms);

export const chatRouter = Router();
chatRouter.use(authGuard);
chatRouter.get("/rooms/:roomId/messages", ctrl.listMessages);
chatRouter.post("/rooms/:roomId/messages", ctrl.sendMessage);
chatRouter.post("/rooms/:roomId/read", ctrl.markRead);
chatRouter.get("/rooms/:roomId/read", ctrl.getReadState);
chatRouter.patch("/messages/:messageId", ctrl.editMessage);
chatRouter.delete("/messages/:messageId", ctrl.deleteMessage);

export const chatAdminRouter = Router();
chatAdminRouter.use(authGuard);
chatAdminRouter.post(
  "/rooms",
  freshRoleGuard("admin", "superadmin", "instructor"),
  ctrl.createRoom,
);

export default chatRouter;
