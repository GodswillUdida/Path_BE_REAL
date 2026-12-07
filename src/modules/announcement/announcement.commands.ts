/**
 * announcement.commands.ts — mutations + leased publish + bounded fan-out.
 *
 * Recipient semantics on retry: RE-RESOLVE eligibility at each attempt.
 * Notifications use stable dedupeKey `announcement:{id}` so partial success
 * is completed without duplicates; users who lost eligibility are skipped;
 * newly eligible users are included.
 */

import prisma from "@/lib/prisma";
import { conflict, notFound } from "@/utils/errors";
import { fanOutNotifications } from "@/modules/notifications/notification.service";
import * as repo from "./announcement.repo";
import {
  scheduleAnnouncementPublish,
  cancelScheduledAnnouncementPublish,
} from "./announcement.queue";
import type {
  CreateAnnouncementInput,
  UpdateAnnouncementInput,
} from "./announcement.schema";

type Actor = { id: string; role: string };

const EDITABLE = new Set(["DRAFT", "SCHEDULED"]);

function alreadyPublishedError() {
  const err = conflict("Announcement is already published", {
    code: "ALREADY_PUBLISHED",
  }) as Error & { code: string };
  err.code = "ALREADY_PUBLISHED";
  return err;
}

export async function createAnnouncementCommand(
  actor: Actor,
  input: CreateAnnouncementInput,
) {
  const targets: Array<{ cohortId?: string; courseId?: string }> = [];
  if (input.audience === "TARGETED") {
    for (const id of input.cohortIds ?? []) targets.push({ cohortId: id });
    for (const id of input.courseIds ?? []) targets.push({ courseId: id });
  }

  let status: "DRAFT" | "SCHEDULED" = "DRAFT";
  if (!input.publish && input.scheduledFor) status = "SCHEDULED";

  const row = await repo.createAnnouncement(prisma, {
    title: input.title,
    body: input.body,
    audience: input.audience,
    status,
    sendEmail: false,
    isPinned: input.isPinned,
    scheduledFor: input.scheduledFor ?? null,
    publishedAt: null,
    createdById: actor.id,
    targets,
  });

  if (status === "SCHEDULED" && input.scheduledFor) {
    await scheduleAnnouncementPublish(row.id, input.scheduledFor);
  }

  if (input.publish) {
    return publishAnnouncementCommand(actor, row.id);
  }

  return row;
}

export async function updateAnnouncementCommand(
  actor: Actor,
  id: string,
  input: UpdateAnnouncementInput,
) {
  const existing = await repo.findById(prisma, id);
  if (!existing) throw notFound("Announcement not found");
  if (!EDITABLE.has(existing.status)) {
    throw conflict(`Cannot edit announcement in status ${existing.status}`, {
      code: "INVALID_STATUS_TRANSITION",
    });
  }

  const nextScheduled =
    input.scheduledFor !== undefined ? input.scheduledFor : existing.scheduledFor;

  let nextStatus = existing.status as "DRAFT" | "SCHEDULED";
  if (input.scheduledFor !== undefined) {
    if (input.scheduledFor === null) nextStatus = "DRAFT";
    else if (input.scheduledFor.getTime() > Date.now()) nextStatus = "SCHEDULED";
    else {
      throw conflict("scheduledFor must be in the future", {
        code: "INVALID_SCHEDULE",
      });
    }
  }

  const updated = await repo.updateAnnouncement(prisma, id, {
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.body !== undefined ? { body: input.body } : {}),
    ...(input.isPinned !== undefined ? { isPinned: input.isPinned } : {}),
    ...(input.scheduledFor !== undefined
      ? { scheduledFor: input.scheduledFor, status: nextStatus }
      : {}),
  });

  if (input.scheduledFor !== undefined) {
    await cancelScheduledAnnouncementPublish(id);
    if (nextStatus === "SCHEDULED" && nextScheduled) {
      await scheduleAnnouncementPublish(id, nextScheduled);
    }
  }

  return updated;
}

export async function publishAnnouncementCommand(
  actor: Actor,
  id: string,
  opts?: { fromScheduler?: boolean; reclaimExpired?: boolean },
) {
  await cancelScheduledAnnouncementPublish(id);

  const existing = await repo.findById(prisma, id);
  if (!existing) throw notFound("Announcement not found");

  if (opts?.fromScheduler && existing.status !== "SCHEDULED") {
    if (existing.status === "PUBLISHED") throw alreadyPublishedError();
    if (existing.status === "PUBLISHING" && opts.reclaimExpired) {
      // fall through to reclaim
    } else if (existing.status === "PUBLISHING") {
      return existing;
    } else {
      return existing;
    }
  }

  let token: string | null = null;

  if (opts?.reclaimExpired || existing.status === "PUBLISHING") {
    const reclaimed = await repo.reclaimExpiredPublishLease(prisma, id);
    if (reclaimed) token = reclaimed.token;
  }

  if (!token) {
    const claimed = await repo.claimPublishLease(prisma, id);
    if (claimed) token = claimed.token;
  }

  if (!token) {
    const again = await repo.findById(prisma, id);
    if (!again) throw notFound("Announcement not found");
    if (again.status === "PUBLISHED") throw alreadyPublishedError();
    if (again.status === "PUBLISHING") {
      return again;
    }
    throw conflict(`Cannot publish announcement in status ${again.status}`, {
      code: "INVALID_STATUS_TRANSITION",
    });
  }

  try {
    let recipientCount = 0;
    for await (const page of repo.iterateRecipientUserIds(prisma, {
      id,
      audience: existing.audience,
    })) {
      const stillOwner = await repo.extendPublishLease(prisma, id, token);
      if (!stillOwner) {
        throw conflict("Publication lease lost", { code: "LEASE_LOST" });
      }

      await fanOutNotifications(
        page.map((userId) => ({ userId })),
        {
          type: "ANNOUNCEMENT",
          title: existing.title,
          body: existing.body.slice(0, 500),
          refType: "Announcement",
          refId: id,
          dedupeKey: `announcement:${id}`,
          data: { announcementId: id },
        },
      );
      recipientCount += page.length;
    }

    const finalized = await repo.finalizePublished(prisma, id, token, recipientCount);
    if (!finalized) {
      const cur = await repo.findById(prisma, id);
      if (cur?.status === "PUBLISHED") throw alreadyPublishedError();
      throw conflict("Failed to finalize publication (lease lost)", {
        code: "LEASE_LOST",
      });
    }
    return finalized;
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== "ALREADY_PUBLISHED") {
      await repo.failPublishWithLease(
        prisma,
        id,
        token,
        (err as Error).message ?? "publish failed",
      );
    }
    throw err;
  }
}

export async function unpublishAnnouncementCommand(actor: Actor, id: string) {
  const existing = await repo.findById(prisma, id);
  if (!existing) throw notFound("Announcement not found");
  if (existing.status !== "PUBLISHED" && existing.status !== "SCHEDULED") {
    throw conflict(`Cannot unpublish from status ${existing.status}`, {
      code: "INVALID_STATUS_TRANSITION",
    });
  }
  await cancelScheduledAnnouncementPublish(id);
  return repo.setStatus(prisma, id, "DRAFT", {
    publishedAt: null,
    scheduledFor: null,
  });
}

export async function archiveAnnouncementCommand(actor: Actor, id: string) {
  const existing = await repo.findById(prisma, id);
  if (!existing) throw notFound("Announcement not found");
  await cancelScheduledAnnouncementPublish(id);
  return repo.setStatus(prisma, id, "CANCELLED");
}

export async function deleteAnnouncementCommand(actor: Actor, id: string) {
  const existing = await repo.findById(prisma, id);
  if (!existing) throw notFound("Announcement not found");
  await cancelScheduledAnnouncementPublish(id);
  return repo.softDelete(prisma, id);
}
