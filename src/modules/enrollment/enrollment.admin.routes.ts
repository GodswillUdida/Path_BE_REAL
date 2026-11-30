// enrollment.admin.routes.ts  (mount at /v1/admin/enrollments)

import { Router } from "express";
import {
  grantEnrollment,
  suspendEnrollment,
  restoreEnrollment,
  revokeEnrollment,
} from "./enrollment.admin.controller";
import { authGuard } from "../../middleware/authGuard";
import { freshRoleGuard } from "../../middleware/freshRoleGuard";

const r = Router();

r.post("/grants", authGuard, freshRoleGuard("admin", "superadmin"), grantEnrollment);
r.post("/suspend", authGuard, freshRoleGuard("admin", "superadmin"), suspendEnrollment);
r.post("/restore", authGuard, freshRoleGuard("admin", "superadmin"), restoreEnrollment);
r.post("/revoke", authGuard, freshRoleGuard("admin", "superadmin"), revokeEnrollment);

export default r;
