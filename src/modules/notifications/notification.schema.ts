import { z } from "zod";
import { NotificationType } from "@prisma/client";

const uuid = z.string().uuid();

export const listNotificationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  unreadOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  type: z.nativeEnum(NotificationType).optional(),
});

export const notificationIdParamSchema = z.object({
  id: uuid,
});

export const createNotificationInputSchema = z.object({
  userId: uuid,
  type: z.nativeEnum(NotificationType),
  title: z.string().trim().min(1).max(300),
  body: z.string().trim().max(5000).optional().nullable(),
  refType: z.string().trim().max(64).optional().nullable(),
  refId: z.string().trim().max(64).optional().nullable(),
  data: z.record(z.string(), z.unknown()).optional().nullable(),
  /** Required for idempotent fan-out. Must be unique per user. */
  dedupeKey: z.string().trim().min(1).max(200),
});

export type CreateNotificationInput = z.infer<typeof createNotificationInputSchema>;
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;
