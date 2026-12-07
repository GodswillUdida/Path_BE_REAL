import { z } from "zod";
import { ChatMessageType } from "@prisma/client";

const uuid = z.string().uuid();

export const createRoomSchema = z.object({
  cohortId: uuid,
  name: z.string().trim().min(1).max(100).default("General"),
  isReadOnly: z.boolean().default(false),
});

export const sendMessageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
  type: z.nativeEnum(ChatMessageType).default("TEXT"),
  replyToId: uuid.optional().nullable(),
  clientMessageId: z.string().trim().min(1).max(64).optional(),
  attachments: z
    .array(
      z.object({
        url: z.string().url(),
        mimeType: z.string().max(100).optional(),
        sizeBytes: z.number().int().nonnegative().optional(),
      }),
    )
    .max(5)
    .default([]),
});

export const editMessageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export const listMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.string().optional(),
  after: z.string().optional(),
  beforeId: uuid.optional(),
  afterId: uuid.optional(),
});

export const roomIdParamSchema = z.object({
  roomId: uuid,
});

export const messageIdParamSchema = z.object({
  messageId: uuid,
});

export const markReadSchema = z.object({
  lastReadAt: z.coerce.date().optional(),
});

export type CreateRoomInput = z.infer<typeof createRoomSchema>;
export type SendMessageInput = z.infer<typeof sendMessageSchema>;
export type EditMessageInput = z.infer<typeof editMessageSchema>;
export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;
