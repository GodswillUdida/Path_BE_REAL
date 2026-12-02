import prisma from "@/lib/prisma";
import { forbidden, badRequest, notFound } from "../../utils/errors";
import {
  canCreateAccessOverride,
  assertOverrideDuration,
  MAX_OVERRIDE_MS,
} from "./access.policy";

export async function createAccessOverrideService(
  actor: { id: string; role: string },
  input: {
    userId: string;
    resourceType: "COURSE" | "TOPIC" | "COHORT" | "LIVE_SESSION";
    resourceId: string;
    allowedAction: string;
    reason: string;
    expiresAt: Date;
  },
) {
  if (!canCreateAccessOverride(actor)) throw forbidden("Admin access required");
  if (!input.reason?.trim()) throw badRequest("reason is required");
  assertOverrideDuration(input.expiresAt);

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findFirst({
      where: { id: input.userId, deletedAt: null },
      select: { id: true },
    });
    if (!user) throw notFound("User not found");

    const row = await (tx as any).accessOverride.create({
      data: {
        userId: input.userId,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        allowedAction: input.allowedAction,
        reason: input.reason.trim(),
        createdById: actor.id,
        expiresAt: input.expiresAt,
      },
    });

    await tx.adminAuditLog.create({
      data: {
        adminId: actor.id,
        action: "ACCESS_OVERRIDE_CREATED",
        targetType: "AccessOverride",
        targetId: row.id,
        metadata: {
          userId: input.userId,
          resourceType: input.resourceType,
          resourceId: input.resourceId,
          allowedAction: input.allowedAction,
          reason: input.reason,
          expiresAt: input.expiresAt.toISOString(),
          maxDurationMs: MAX_OVERRIDE_MS,
        },
      },
    });

    return row;
  });
}

export async function revokeAccessOverrideService(
  actor: { id: string; role: string },
  input: { overrideId: string; reason: string },
) {
  if (!canCreateAccessOverride(actor)) throw forbidden("Admin access required");
  if (!input.reason?.trim()) throw badRequest("reason is required");

  return prisma.$transaction(async (tx) => {
    const row = await (tx as any).accessOverride.findUnique({ where: { id: input.overrideId } });
    if (!row) throw notFound("AccessOverride not found");
    if (row.revokedAt) return { ...row, alreadyRevoked: true };

    const updated = await (tx as any).accessOverride.update({
      where: { id: row.id },
      data: {
        revokedAt: new Date(),
        revokedById: actor.id,
        revokeReason: input.reason.trim(),
      },
    });

    await tx.adminAuditLog.create({
      data: {
        adminId: actor.id,
        action: "ACCESS_OVERRIDE_REVOKED",
        targetType: "AccessOverride",
        targetId: row.id,
        metadata: { reason: input.reason },
      },
    });

    return { ...updated, alreadyRevoked: false };
  });
}
