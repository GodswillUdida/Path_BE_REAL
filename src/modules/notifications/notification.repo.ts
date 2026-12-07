/**
 * notification.repo.ts — data access only.
 */

import type { PrismaClient, Prisma, NotificationType } from "@prisma/client";
import { notificationDetailSelect, notificationListSelect } from "./notification.select";

type Db = PrismaClient | Prisma.TransactionClient;

export type CreateNotificationRow = {
  userId: string;
  type: NotificationType;
  title: string;
  body?: string | null;
  refType?: string | null;
  refId?: string | null;
  data?: Prisma.InputJsonValue | null;
  dedupeKey: string;
};

/**
 * Idempotent create. Unique on (userId, dedupeKey).
 * Returns { row, created }.
 */
export async function upsertNotification(
  db: Db,
  input: CreateNotificationRow,
): Promise<{ id: string; created: boolean }> {
  try {
    const row = await db.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        refType: input.refType ?? null,
        refId: input.refId ?? null,
        data: input.data ?? undefined,
        dedupeKey: input.dedupeKey,
      },
      select: { id: true },
    });
    return { id: row.id, created: true };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === "P2002") {
      const existing = await db.notification.findUnique({
        where: {
          userId_dedupeKey: {
            userId: input.userId,
            dedupeKey: input.dedupeKey,
          },
        },
        select: { id: true },
      });
      if (existing) return { id: existing.id, created: false };
    }
    throw err;
  }
}

export async function listForUser(
  db: Db,
  userId: string,
  opts: {
    skip: number;
    take: number;
    unreadOnly?: boolean;
    type?: NotificationType;
  },
) {
  const where: Prisma.NotificationWhereInput = {
    userId,
    ...(opts.unreadOnly ? { readAt: null } : {}),
    ...(opts.type ? { type: opts.type } : {}),
  };

  const [rows, total, unreadCount] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: opts.skip,
      take: opts.take,
      select: notificationListSelect,
    }),
    db.notification.count({ where }),
    db.notification.count({ where: { userId, readAt: null } }),
  ]);

  return { rows, total, unreadCount };
}

export async function findOwned(
  db: Db,
  id: string,
  userId: string,
) {
  return db.notification.findFirst({
    where: { id, userId },
    select: notificationDetailSelect,
  });
}

export async function markRead(
  db: Db,
  id: string,
  userId: string,
  now: Date = new Date(),
): Promise<{ id: string; readAt: Date | null } | null> {
  const existing = await db.notification.findFirst({
    where: { id, userId },
    select: { id: true, readAt: true },
  });
  if (!existing) return null;
  if (existing.readAt) return existing;

  return db.notification.update({
    where: { id },
    data: { readAt: now },
    select: { id: true, readAt: true },
  });
}

export async function markAllRead(
  db: Db,
  userId: string,
  now: Date = new Date(),
): Promise<number> {
  const result = await db.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: now },
  });
  return result.count;
}

export async function unreadCount(db: Db, userId: string): Promise<number> {
  return db.notification.count({ where: { userId, readAt: null } });
}
