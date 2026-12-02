/**
 * Topic / video playback authorization — delegates to centralized policy.
 * Import from topic.service instead of using status-only repo checks.
 */

import type { PrismaClient, Prisma } from "@prisma/client";
import { canAccessCourse, requireCourseAccess } from "@/modules/access/access.policy";

type Db = PrismaClient | Prisma.TransactionClient;

/** Returns true when the user may play course content (status + access window + overrides). */
export async function checkTopicCourseAccess(
  db: Db,
  userId: string,
  courseId: string,
): Promise<boolean> {
  return canAccessCourse(db, userId, courseId, "CONTENT_READ");
}

export async function requireTopicCourseAccess(
  db: Db,
  userId: string,
  courseId: string,
): Promise<void> {
  await requireCourseAccess(db, userId, courseId, "CONTENT_READ");
}
