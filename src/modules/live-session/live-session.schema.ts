import { z } from "zod";
import { LiveSessionProvider, LiveSessionStatus } from "@prisma/client";

const uuid = z.string().uuid();
const nonEmpty = z.string().trim().min(1);

export const createLiveSessionSchema = z
  .object({
    title: nonEmpty.max(200),
    description: z.string().trim().max(5000).optional().nullable(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    provider: z.nativeEnum(LiveSessionProvider).default("GOOGLE_MEET"),
    joinUrl: z.string().url().max(2000).optional().nullable(),
    passcode: z.string().trim().max(100).optional().nullable(),
    fallbackJoinUrl: z.string().url().max(2000).optional().nullable(),
    roomName: z.string().trim().max(200).optional().nullable(),
    meetingAccountId: uuid.optional().nullable(),
    hostId: uuid.optional().nullable(),
    courseId: uuid.optional().nullable(),
    cohortIds: z.array(uuid).min(1).max(20),
    listedPublicly: z.boolean().default(true),
  })
  .superRefine((d, ctx) => {
    if (d.endsAt <= d.startsAt) {
      ctx.addIssue({
        code: "custom",
        message: "endsAt must be after startsAt",
        path: ["endsAt"],
      });
    }
    if (d.provider !== "LIVEKIT" && !d.joinUrl) {
      ctx.addIssue({
        code: "custom",
        message: "joinUrl is required for non-LIVEKIT providers",
        path: ["joinUrl"],
      });
    }
    if (d.provider === "LIVEKIT" && !d.roomName) {
      ctx.addIssue({
        code: "custom",
        message: "roomName is required for LIVEKIT",
        path: ["roomName"],
      });
    }
  });

export const updateLiveSessionSchema = z
  .object({
    title: nonEmpty.max(200).optional(),
    description: z.string().trim().max(5000).optional().nullable(),
    startsAt: z.coerce.date().optional(),
    endsAt: z.coerce.date().optional(),
    provider: z.nativeEnum(LiveSessionProvider).optional(),
    joinUrl: z.string().url().max(2000).optional().nullable(),
    passcode: z.string().trim().max(100).optional().nullable(),
    fallbackJoinUrl: z.string().url().max(2000).optional().nullable(),
    roomName: z.string().trim().max(200).optional().nullable(),
    meetingAccountId: uuid.optional().nullable(),
    hostId: uuid.optional().nullable(),
    listedPublicly: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: "At least one field is required",
  });

export const listLiveSessionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(LiveSessionStatus).optional(),
  cohortId: uuid.optional(),
  upcomingOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export const liveSessionIdParamSchema = z.object({
  id: uuid,
});

export const attendanceSchema = z.object({
  status: z.enum(["PRESENT", "ABSENT", "LATE", "EXCUSED"]).default("PRESENT"),
});

export type CreateLiveSessionInput = z.infer<typeof createLiveSessionSchema>;
export type UpdateLiveSessionInput = z.infer<typeof updateLiveSessionSchema>;
export type ListLiveSessionsQuery = z.infer<typeof listLiveSessionsQuerySchema>;
