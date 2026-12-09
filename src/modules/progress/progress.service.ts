/**
 * Progress service — attempt-aware writes.
 * Uses access guards + LearningAttempt resolution so multi-attempt learners
 * never have progress silently assigned to the wrong attempt.
 */

import prisma from "@/lib/prisma";
import { forbidden } from "@/utils/errors";
import { withTransaction } from "@/utils/withTransaction";
import { assertEnrollmentOwnership, assertTopicInCourse } from "./progress.guard";
import { ProgressRepo } from "./progress.repo";
import {
  markAttemptInProgress,
  resolveAttemptForProgress,
  rethrowAttemptError,
} from "@/modules/enrollment/enrollment.attempt.service";

export interface UpsertProgressInput {
  enrollmentId: string;
  topicId: string;
  watchedSeconds?: number;
  completed?: boolean;
  /** Required when the enrollment has multiple non-abandoned attempts. */
  attemptId?: string;
}

export const upsertProgress = async (input: UpsertProgressInput, userId: string) => {
  const { enrollmentId, topicId, watchedSeconds, attemptId } = input;

  const enrollment = await assertEnrollmentOwnership(enrollmentId, userId);
  const topic = await assertTopicInCourse(topicId, enrollment.courseId);

  const hasValidDuration =
    typeof topic.durationSeconds === "number" && topic.durationSeconds > 0;

  const autoCompleted =
    input.completed ??
    (hasValidDuration &&
      !!watchedSeconds &&
      watchedSeconds >= topic.durationSeconds! * 0.9);

  try {
    return await withTransaction(async (tx) => {
      const resolvedAttemptId = await resolveAttemptForProgress(
        tx,
        enrollmentId,
        attemptId,
      );
      await markAttemptInProgress(tx, resolvedAttemptId);

      // Use repo through prisma on tx for attempt-scoped write
      return tx.progress.upsert({
        where: {
          attemptId_topicId: { attemptId: resolvedAttemptId, topicId },
        },
        create: {
          enrollmentId,
          topicId,
          attemptId: resolvedAttemptId,
          watchedSeconds: watchedSeconds ?? 0,
          completed: autoCompleted,
          lastWatchedAt: new Date(),
        },
        update: {
          watchedSeconds,
          completed: autoCompleted,
          lastWatchedAt: new Date(),
          attemptId: resolvedAttemptId,
        },
        include: {
          topic: { select: { id: true, title: true, durationSeconds: true } },
        },
      });
    });
  } catch (e) {
    rethrowAttemptError(e);
  }
};

export const markTopicComplete = async (
  enrollmentId: string,
  topicId: string,
  userId: string,
  completed = true,
  attemptId?: string,
) => {
  const enrollment = await assertEnrollmentOwnership(enrollmentId, userId);
  await assertTopicInCourse(topicId, enrollment.courseId);

  try {
    return await withTransaction(async (tx) => {
      const resolvedAttemptId = await resolveAttemptForProgress(
        tx,
        enrollmentId,
        attemptId,
      );
      await markAttemptInProgress(tx, resolvedAttemptId);

      return tx.progress.upsert({
        where: { attemptId_topicId: { attemptId: resolvedAttemptId, topicId } },
        create: {
          enrollmentId,
          topicId,
          attemptId: resolvedAttemptId,
          completed,
          lastWatchedAt: new Date(),
        },
        update: {
          completed,
          lastWatchedAt: new Date(),
          attemptId: resolvedAttemptId,
        },
        include: { topic: { select: { id: true, title: true } } },
      });
    });
  } catch (e) {
    rethrowAttemptError(e);
  }
};

export const getProgressByEnrollment = async (
  enrollmentId: string,
  userId: string,
  attemptId?: string,
) => {
  await assertEnrollmentOwnership(enrollmentId, userId);

  const records = await prisma.progress.findMany({
    where: {
      enrollmentId,
      ...(attemptId ? { attemptId } : {}),
    },
    include: {
      topic: {
        select: { id: true, title: true, durationSeconds: true, videoStatus: true },
      },
    },
    orderBy: { updatedAt: "asc" },
  });

  const totalTopics = records.length;
  const completedCount = records.filter((r) => r.completed).length;
  const percentage =
    totalTopics > 0 ? Math.round((completedCount / totalTopics) * 100) : 0;

  return { records, completedCount, totalTopics, percentage, attemptId: attemptId ?? null };
};

export const getSingleProgress = async (
  enrollmentId: string,
  topicId: string,
  userId: string,
  attemptId?: string,
) => {
  await assertEnrollmentOwnership(enrollmentId, userId);

  try {
    return await withTransaction(async (tx) => {
      const resolvedAttemptId = await resolveAttemptForProgress(
        tx,
        enrollmentId,
        attemptId,
      );
      return tx.progress.findUnique({
        where: { attemptId_topicId: { attemptId: resolvedAttemptId, topicId } },
        include: { topic: { select: { id: true, title: true, durationSeconds: true } } },
      });
    });
  } catch (e) {
    rethrowAttemptError(e);
  }
};

export const resetEnrollmentProgress = async (enrollmentId: string, userId: string) => {
  await assertEnrollmentOwnership(enrollmentId, userId);
  const { count } = await prisma.progress.deleteMany({ where: { enrollmentId } });
  return { deletedCount: count };
};

export const getProgressSummary = async (userId: string) => {
  const enrollments = await prisma.enrollment.findMany({
    where: { userId },
    include: {
      progressRecords: true,
      course: { include: { modules: { include: { topics: true } } } },
    },
  });

  let totalCompleted = 0;
  let totalLessons = 0;
  let timeSpent = 0;

  for (const e of enrollments) {
    const lessons = e.course.modules.flatMap((m) => m.topics);
    totalLessons += lessons.length;
    totalCompleted += e.progressRecords.filter((p) => p.completed).length;
    timeSpent += e.progressRecords.reduce((sum, p) => sum + (p.watchedSeconds ?? 0), 0);
  }

  return {
    totalCompleted,
    totalLessons,
    timeSpentMinutes: Math.floor(timeSpent / 60),
    xp: totalCompleted * 10,
    streak: 0,
  };
};

export const getCourseProgressAdmin = async (
  courseId: string,
  actorId: string,
  actorRole: string,
) => {
  if (actorRole === "instructor") {
    const ownedCourse = await prisma.course.findFirst({
      where: { id: courseId, instructorId: actorId, deletedAt: null },
      select: { id: true },
    });
    if (!ownedCourse) {
      throw forbidden("You do not have permission to view this course's progress");
    }
  }

  const enrollments = await prisma.enrollment.findMany({
    where: { courseId },
    select: {
      id: true,
      user: { select: { id: true, name: true, email: true } },
      progressRecords: { select: { completed: true, updatedAt: true } },
    },
  });

  const totalTopics = await prisma.topic.count({
    where: { deletedAt: null, module: { courseId, deletedAt: null } },
  });

  return enrollments.map((e) => {
    const completedCount = e.progressRecords.filter((p) => p.completed).length;
    const percentage =
      totalTopics > 0 ? Math.round((completedCount / totalTopics) * 100) : 0;
    const lastActivity =
      e.progressRecords.map((p) => p.updatedAt).sort((a, b) => b.getTime() - a.getTime())[0] ??
      null;

    return { enrollmentId: e.id, user: e.user, totalTopics, completedCount, percentage, lastActivity };
  });
};
