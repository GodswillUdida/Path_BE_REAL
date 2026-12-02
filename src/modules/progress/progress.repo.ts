import prisma from "@/lib/prisma";

export const ProgressRepo = {
  findEnrollmentById(enrollmentId: string) {
    return prisma.enrollment.findUnique({
      where: { id: enrollmentId },
      select: {
        userId: true,
        courseId: true,
        status: true,
        startedAt: true,
        expiresAt: true,
      },
    });
  },

  topicExistsInCourse(topicId: string, courseId: string) {
    return prisma.topic.findFirst({
      where: {
        id: topicId,
        module: {
          courseId,
        },
      },
      select: { id: true, durationSeconds: true },
    });
  },

  upsertProgress(data: {
    enrollmentId: string;
    topicId: string;
    attemptId?: string;
    watchedSeconds?: number;
    completed: boolean;
  }) {
    return prisma.progress.upsert({
      where: {
        attemptId_topicId: {
          attemptId: data.attemptId!,
          topicId: data.topicId,
        },
      },
      create: {
        enrollmentId: data.enrollmentId,
        topicId: data.topicId,
        attemptId: data.attemptId ?? null,
        watchedSeconds: data.watchedSeconds ?? 0,
        completed: data.completed,
        lastWatchedAt: new Date(),
      },
      update: {
        watchedSeconds: data.watchedSeconds,
        completed: data.completed,
        lastWatchedAt: new Date(),
        ...(data.attemptId ? { attemptId: data.attemptId } : {}),
      },
      include: {
        topic: {
          select: { id: true, title: true, durationSeconds: true },
        },
      },
    });
  },
};
