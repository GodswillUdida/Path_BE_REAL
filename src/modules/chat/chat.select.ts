import type { Prisma } from "@prisma/client";

export const roomSelect = {
  id: true,
  cohortId: true,
  courseId: true,
  name: true,
  isReadOnly: true,
  isArchived: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ChatRoomSelect;

export const messageSelect = {
  id: true,
  roomId: true,
  senderId: true,
  type: true,
  body: true,
  attachments: true,
  replyToId: true,
  clientMessageId: true,
  editedAt: true,
  deletedAt: true,
  deletedById: true,
  createdAt: true,
  sender: {
    select: {
      id: true,
      name: true,
      role: true,
    },
  },
} satisfies Prisma.ChatMessageSelect;
