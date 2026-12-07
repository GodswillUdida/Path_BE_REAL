import type { PrismaClient, Prisma } from "@prisma/client";
import { messageSelect, roomSelect } from "./chat.select";

type Db = PrismaClient | Prisma.TransactionClient;

export async function findRoom(db: Db, roomId: string) {
  return db.chatRoom.findUnique({
    where: { id: roomId },
    select: roomSelect,
  });
}

export async function listCohortRooms(db: Db, cohortId: string) {
  return db.chatRoom.findMany({
    where: { cohortId, isArchived: false },
    orderBy: { createdAt: "asc" },
    select: roomSelect,
  });
}

export async function createRoom(
  db: Db,
  data: { cohortId: string; name: string; isReadOnly: boolean },
) {
  return db.chatRoom.create({
    data: {
      cohortId: data.cohortId,
      name: data.name,
      isReadOnly: data.isReadOnly,
    },
    select: roomSelect,
  });
}

export async function ensureDefaultRoom(db: Db, cohortId: string) {
  const existing = await db.chatRoom.findFirst({
    where: { cohortId, name: "General", isArchived: false },
    select: roomSelect,
  });
  if (existing) return existing;
  return createRoom(db, { cohortId, name: "General", isReadOnly: false });
}

export async function createMessage(
  db: Db,
  data: {
    roomId: string;
    senderId: string;
    type: string;
    body: string;
    replyToId?: string | null;
    clientMessageId?: string | null;
    attachments: unknown;
  },
) {
  try {
    return await db.chatMessage.create({
      data: {
        roomId: data.roomId,
        senderId: data.senderId,
        type: data.type as any,
        body: data.body,
        replyToId: data.replyToId ?? null,
        clientMessageId: data.clientMessageId ?? null,
        attachments: data.attachments as Prisma.InputJsonValue,
      },
      select: messageSelect,
    });
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === "P2002" && data.clientMessageId) {
      const existing = await db.chatMessage.findFirst({
        where: {
          roomId: data.roomId,
          senderId: data.senderId,
          clientMessageId: data.clientMessageId,
        },
        select: messageSelect,
      });
      if (existing) return existing;
    }
    throw err;
  }
}

export async function findMessage(db: Db, messageId: string) {
  return db.chatMessage.findUnique({
    where: { id: messageId },
    select: { ...messageSelect, room: { select: roomSelect } },
  });
}

export async function updateMessageBody(
  db: Db,
  messageId: string,
  body: string,
  now: Date = new Date(),
) {
  return db.chatMessage.update({
    where: { id: messageId },
    data: { body, editedAt: now },
    select: messageSelect,
  });
}

export async function softDeleteMessage(
  db: Db,
  messageId: string,
  deletedById: string,
  now: Date = new Date(),
) {
  return db.chatMessage.update({
    where: { id: messageId },
    data: {
      deletedAt: now,
      deletedById,
      body: null,
    },
    select: messageSelect,
  });
}

export async function listMessages(
  db: Db,
  roomId: string,
  opts: {
    take: number;
    before?: Date;
    after?: Date;
    beforeId?: string;
    afterId?: string;
  },
) {
  const where: Prisma.ChatMessageWhereInput = {
    roomId,
    ...(opts.before
      ? {
          OR: [
            { createdAt: { lt: opts.before } },
            ...(opts.beforeId
              ? [{ createdAt: opts.before, id: { lt: opts.beforeId } }]
              : []),
          ],
        }
      : {}),
    ...(opts.after
      ? {
          OR: [
            { createdAt: { gt: opts.after } },
            ...(opts.afterId
              ? [{ createdAt: opts.after, id: { gt: opts.afterId } }]
              : []),
          ],
        }
      : {}),
  };

  const rows = await db.chatMessage.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: opts.take,
    select: messageSelect,
  });

  return rows.reverse();
}

export async function upsertReadState(
  db: Db,
  roomId: string,
  userId: string,
  lastReadAt: Date,
) {
  return db.chatReadState.upsert({
    where: { roomId_userId: { roomId, userId } },
    create: { roomId, userId, lastReadAt },
    update: { lastReadAt },
    select: { roomId: true, userId: true, lastReadAt: true },
  });
}

export async function getReadState(db: Db, roomId: string, userId: string) {
  return db.chatReadState.findUnique({
    where: { roomId_userId: { roomId, userId } },
    select: { lastReadAt: true },
  });
}
