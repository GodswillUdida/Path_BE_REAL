import type { Prisma } from "@prisma/client";

export const notificationListSelect = {
  id: true,
  type: true,
  title: true,
  body: true,
  refType: true,
  refId: true,
  data: true,
  readAt: true,
  createdAt: true,
} satisfies Prisma.NotificationSelect;

export const notificationDetailSelect = {
  ...notificationListSelect,
  dedupeKey: true,
  userId: true,
} satisfies Prisma.NotificationSelect;
