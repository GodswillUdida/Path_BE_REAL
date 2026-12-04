/**
 * community.repo.ts — Prisma access for community membership resolution.
 * Services must not call Prisma directly for these lookups.
 */

import type { PrismaClient, Prisma } from "@prisma/client";
import type { MembershipSnapshot, EligibleRecipient } from "./community.types";

type Db = PrismaClient | Prisma.TransactionClient;

export async function loadMembershipSnapshot(
  db: Db,
  cohortId: string,
  userId: string,
): Promise<MembershipSnapshot | null> {
  const cohort = await db.cohort.findFirst({
    where: { id: cohortId },
    select: {
      id: true,
      status: true,
      completionPolicy: true,
      endsAt: true,
      deletedAt: true,
    },
  });
  if (!cohort) return null;

  const [profile, member, instructor] = await Promise.all([
    db.studentProfile.findUnique({
      where: { userId },
      select: { status: true },
    }),
    db.cohortMember.findUnique({
      where: { cohortId_userId: { cohortId, userId } },
      select: {
        status: true,
        expiresAt: true,
        chatMutedUntil: true,
      },
    }),
    db.cohortInstructor.findUnique({
      where: { cohortId_userId: { cohortId, userId } },
      select: { id: true },
    }),
  ]);

  return {
    userId,
    cohortId,
    memberStatus: member?.status ?? null,
    memberExpiresAt: member?.expiresAt ?? null,
    chatMutedUntil: member?.chatMutedUntil ?? null,
    profileStatus: profile?.status ?? null,
    isInstructor: instructor !== null,
    cohortStatus: cohort.status,
    completionPolicy: cohort.completionPolicy,
    cohortEndsAt: cohort.endsAt,
    cohortDeletedAt: cohort.deletedAt,
  };
}

export async function listEligibleMemberRecipients(
  db: Db,
  cohortId: string,
  now: Date = new Date(),
  opts?: { take?: number; cursorUserId?: string },
): Promise<EligibleRecipient[]> {
  const take = opts?.take ?? 500;
  const rows = await db.cohortMember.findMany({
    where: {
      cohortId,
      status: "ACTIVE",
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      student: { status: "ACTIVE" },
      ...(opts?.cursorUserId ? { userId: { gt: opts.cursorUserId } } : {}),
    },
    orderBy: { userId: "asc" },
    take,
    select: {
      userId: true,
      student: {
        select: {
          user: { select: { email: true } },
        },
      },
    },
  });

  return rows.map((r) => ({
    userId: r.userId,
    email: r.student.user.email ?? null,
  }));
}

export async function listAssignedInstructorIds(
  db: Db,
  cohortId: string,
): Promise<string[]> {
  const rows = await db.cohortInstructor.findMany({
    where: { cohortId },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

export async function cohortExists(
  db: Db,
  cohortId: string,
): Promise<boolean> {
  const row = await db.cohort.findFirst({
    where: { id: cohortId, deletedAt: null },
    select: { id: true },
  });
  return row !== null;
}

export async function getCohortMeta(
  db: Db,
  cohortId: string,
): Promise<{
  id: string;
  status: string;
  completionPolicy: string;
  endsAt: Date | null;
  deletedAt: Date | null;
  name: string;
} | null> {
  return db.cohort.findFirst({
    where: { id: cohortId },
    select: {
      id: true,
      status: true,
      completionPolicy: true,
      endsAt: true,
      deletedAt: true,
      name: true,
    },
  });
}
