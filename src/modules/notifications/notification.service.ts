/**
 * notification.service.ts
 *
 * In-app notification API + reusable idempotent creation for domain modules.
 * Fan-out callers must supply a stable dedupeKey per (user, event).
 */

import prisma from "@/lib/prisma";
import { notFound, forbidden } from "@/utils/errors";
import type { NotificationType, Prisma } from "@prisma/client";
import * as repo from "./notification.repo";
import type { CreateNotificationInput, ListNotificationsQuery } from "./notification.schema";

export type NotifyOneInput = {
  userId: string;
  type: NotificationType;
  title: string;
  body?: string | null;
  refType?: string | null;
  refId?: string | null;
  data?: Record<string, unknown> | null;
  dedupeKey: string;
};

export async function createNotification(
  input: NotifyOneInput,
  db: typeof prisma | Prisma.TransactionClient = prisma,
): Promise<{ id: string; created: boolean }> {
  return repo.upsertNotification(db, {
    userId: input.userId,
    type: input.type,
    title: input.title,
    body: input.body,
    refType: input.refType,
    refId: input.refId,
    data: (input.data as Prisma.InputJsonValue) ?? null,
    dedupeKey: input.dedupeKey,
  });
}

export async function fanOutNotifications(
  recipients: Array<{ userId: string }>,
  base: Omit<NotifyOneInput, "userId">,
  db: typeof prisma | Prisma.TransactionClient = prisma,
): Promise<{ created: number; skipped: number }> {
  let created = 0;
  let skipped = 0;
  for (const r of recipients) {
    const result = await createNotification(
      {
        userId: r.userId,
        type: base.type,
        title: base.title,
        body: base.body,
        refType: base.refType,
        refId: base.refId,
        data: base.data,
        dedupeKey: base.dedupeKey,
      },
      db,
    );
    if (result.created) created += 1;
    else skipped += 1;
  }
  return { created, skipped };
}

export async function listNotifications(
  userId: string,
  query: ListNotificationsQuery,
) {
  const skip = (query.page - 1) * query.limit;
  const { rows, total, unreadCount } = await repo.listForUser(prisma, userId, {
    skip,
    take: query.limit,
    unreadOnly: query.unreadOnly,
    type: query.type,
  });
  return {
    data: rows,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit) || 1,
      unreadCount,
    },
  };
}

export async function getNotification(userId: string, id: string) {
  const row = await repo.findOwned(prisma, id, userId);
  if (!row) throw notFound("Notification not found");
  return row;
}

export async function markNotificationRead(userId: string, id: string) {
  const row = await repo.markRead(prisma, id, userId);
  if (!row) throw notFound("Notification not found");
  return row;
}

export async function markAllNotificationsRead(userId: string) {
  const count = await repo.markAllRead(prisma, userId);
  return { marked: count };
}

export async function getUnreadCount(userId: string) {
  const count = await repo.unreadCount(prisma, userId);
  return { unreadCount: count };
}

export async function assertOwnsNotification(userId: string, id: string) {
  const row = await repo.findOwned(prisma, id, userId);
  if (!row) throw notFound("Notification not found");
  if (row.userId !== userId) throw forbidden("Not your notification");
  return row;
}
