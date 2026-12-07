/**
 * chat.service.ts — cohort-scoped messaging with derived membership.
 * Transport: HTTP only (see chat.transport.md).
 */

import prisma from "@/lib/prisma";
import { badRequest, conflict, forbidden, notFound } from "@/utils/errors";
import {
  requireCommunityAccess,
  requireCohortManage,
} from "@/modules/community/community.access";
import * as repo from "./chat.repo";
import type {
  CreateRoomInput,
  SendMessageInput,
  EditMessageInput,
  ListMessagesQuery,
} from "./chat.schema";

type Actor = { id: string; role: string };

function isStaff(role: string) {
  return role === "admin" || role === "superadmin";
}

const EDIT_WINDOW_MS = 15 * 60 * 1000;

async function loadRoomOrThrow(roomId: string) {
  const room = await repo.findRoom(prisma, roomId);
  if (!room || room.isArchived) throw notFound("Chat room not found");
  if (!room.cohortId) {
    throw forbidden("Only cohort chat rooms are supported");
  }
  return room as typeof room & { cohortId: string };
}

async function assertRoomAccess(
  actor: Actor,
  room: { cohortId: string; isReadOnly: boolean },
  action: "READ" | "POST" | "MODERATE",
) {
  if (action === "MODERATE") {
    if (isStaff(actor.role)) return { canModerate: true };
    await requireCohortManage(prisma, actor, room.cohortId);
    return { canModerate: true };
  }

  const decision = await requireCommunityAccess(
    prisma,
    actor,
    room.cohortId,
    action === "POST" ? "POST" : "READ",
  );

  if (action === "POST") {
    if (room.isReadOnly && !isStaff(actor.role) && actor.role !== "instructor") {
      throw forbidden("This room is read-only");
    }
    if (decision.canPost === false) {
      throw forbidden("You cannot post in this room");
    }
  }
  return decision;
}

export async function listRoomsService(actor: Actor, cohortId: string) {
  await requireCommunityAccess(prisma, actor, cohortId, "READ");
  let rooms = await repo.listCohortRooms(prisma, cohortId);
  if (rooms.length === 0) {
    const created = await repo.ensureDefaultRoom(prisma, cohortId);
    rooms = [created];
  }
  return rooms;
}

export async function createRoomService(actor: Actor, input: CreateRoomInput) {
  await requireCohortManage(prisma, actor, input.cohortId);
  return repo.createRoom(prisma, {
    cohortId: input.cohortId,
    name: input.name,
    isReadOnly: input.isReadOnly,
  });
}

export async function sendMessageService(
  actor: Actor,
  roomId: string,
  input: SendMessageInput,
) {
  const room = await loadRoomOrThrow(roomId);
  await assertRoomAccess(actor, room, "POST");

  const body = input.body.replace(/<[^>]*>/g, "").trim();
  if (!body) throw badRequest("Message body cannot be empty");

  if (input.replyToId) {
    const parent = await repo.findMessage(prisma, input.replyToId);
    if (!parent || parent.roomId !== roomId) {
      throw badRequest("Invalid replyToId");
    }
  }

  return repo.createMessage(prisma, {
    roomId,
    senderId: actor.id,
    type: input.type,
    body,
    replyToId: input.replyToId,
    clientMessageId: input.clientMessageId,
    attachments: input.attachments,
  });
}

export async function listMessagesService(
  actor: Actor,
  roomId: string,
  query: ListMessagesQuery,
) {
  const room = await loadRoomOrThrow(roomId);
  await assertRoomAccess(actor, room, "READ");

  const before = query.before ? new Date(query.before) : undefined;
  const after = query.after ? new Date(query.after) : undefined;
  if (before && Number.isNaN(before.getTime())) {
    throw badRequest("Invalid before cursor");
  }
  if (after && Number.isNaN(after.getTime())) {
    throw badRequest("Invalid after cursor");
  }

  const messages = await repo.listMessages(prisma, roomId, {
    take: query.limit,
    before,
    after,
    beforeId: query.beforeId,
    afterId: query.afterId,
  });

  return messages.map((m) =>
    m.deletedAt ? { ...m, body: null, attachments: [] } : m,
  );
}

export async function editMessageService(
  actor: Actor,
  messageId: string,
  input: EditMessageInput,
) {
  const msg = await repo.findMessage(prisma, messageId);
  if (!msg || msg.deletedAt) throw notFound("Message not found");
  if (msg.senderId !== actor.id) {
    throw forbidden("You can only edit your own messages");
  }
  if (Date.now() - msg.createdAt.getTime() > EDIT_WINDOW_MS) {
    throw conflict("Edit window has expired", { code: "EDIT_WINDOW_EXPIRED" });
  }

  const room = await loadRoomOrThrow(msg.roomId);
  await assertRoomAccess(actor, room, "POST");

  const body = input.body.replace(/<[^>]*>/g, "").trim();
  if (!body) throw badRequest("Message body cannot be empty");

  return repo.updateMessageBody(prisma, messageId, body);
}

export async function deleteMessageService(actor: Actor, messageId: string) {
  const msg = await repo.findMessage(prisma, messageId);
  if (!msg || msg.deletedAt) throw notFound("Message not found");

  const room = await loadRoomOrThrow(msg.roomId);
  const isOwner = msg.senderId === actor.id;

  if (isOwner) {
    await assertRoomAccess(actor, room, "POST");
  } else {
    await assertRoomAccess(actor, room, "MODERATE");
  }

  return repo.softDeleteMessage(prisma, messageId, actor.id);
}

export async function markReadService(
  actor: Actor,
  roomId: string,
  lastReadAt?: Date,
) {
  const room = await loadRoomOrThrow(roomId);
  await assertRoomAccess(actor, room, "READ");
  const at = lastReadAt ?? new Date();
  return repo.upsertReadState(prisma, roomId, actor.id, at);
}

export async function getReadStateService(actor: Actor, roomId: string) {
  const room = await loadRoomOrThrow(roomId);
  await assertRoomAccess(actor, room, "READ");
  const state = await repo.getReadState(prisma, roomId, actor.id);
  return { lastReadAt: state?.lastReadAt ?? null };
}
