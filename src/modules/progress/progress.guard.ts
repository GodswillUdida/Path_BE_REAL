/**
 * Progress authorization.
 * Ownership is not enough: enrollment must have active access window and
 * must not be SUSPENDED/REVOKED (via hasActiveAccess).
 */

import { badRequest, forbidden, notFound, unauthorized } from "@/utils/errors";
import { hasActiveAccess } from "@/modules/enrollment/enrollment.access";
import { ProgressRepo } from "./progress.repo";

/** Verify the enrollment belongs to the requesting user and grants active access. */
export async function assertEnrollmentOwnership(
  enrollmentId: string,
  userId: string,
) {
  const enrollment = await ProgressRepo.findEnrollmentById(enrollmentId);

  if (!enrollment) {
    throw notFound("Enrollment not found.");
  }
  if (enrollment.userId !== userId) {
    throw unauthorized("You do not have access to this enrollment.");
  }

  // Prefer full access evaluation (status + window) over expiresAt-only checks.
  const active = hasActiveAccess(
    {
      status: enrollment.status,
      startedAt: enrollment.startedAt,
      expiresAt: enrollment.expiresAt,
    },
    new Date(),
  );
  if (!active) {
    throw forbidden("Enrollment does not grant active access.");
  }

  return enrollment;
}

export async function assertTopicInCourse(topicId: string, courseId: string) {
  const topic = await ProgressRepo.topicExistsInCourse(topicId, courseId);

  if (!topic) {
    throw badRequest("Topic not part of course");
  }

  return topic;
}
