import { z } from "zod";
import { AnnouncementAudience, AnnouncementStatus } from "@prisma/client";

const uuid = z.string().uuid();
const nonEmpty = z.string().trim().min(1);

/**
 * sendEmail is rejected when true: in-app Notification fan-out is live;
 * SMTP announcement delivery is not wired. Do not accept a flag that
 * silently no-ops.
 */
export const createAnnouncementSchema = z
  .object({
    title: nonEmpty.max(200),
    body: nonEmpty.max(50_000),
    audience: z.nativeEnum(AnnouncementAudience).default("TARGETED"),
    cohortIds: z.array(uuid).min(1).max(50).optional(),
    courseIds: z.array(uuid).min(1).max(50).optional(),
    sendEmail: z.boolean().default(false),
    isPinned: z.boolean().default(false),
    scheduledFor: z.coerce.date().optional().nullable(),
    publish: z.boolean().default(false),
  })
  .superRefine((d, ctx) => {
    if (d.sendEmail === true) {
      ctx.addIssue({
        code: "custom",
        message:
          "Announcement email delivery is not enabled. Omit sendEmail or set it to false; members receive in-app notifications on publish.",
        path: ["sendEmail"],
      });
    }
    if (d.audience === "TARGETED") {
      const hasCohort = (d.cohortIds?.length ?? 0) > 0;
      const hasCourse = (d.courseIds?.length ?? 0) > 0;
      if (!hasCohort && !hasCourse) {
        ctx.addIssue({
          code: "custom",
          message: "TARGETED announcements require at least one cohortId or courseId",
          path: ["cohortIds"],
        });
      }
    }
    if (d.scheduledFor && d.scheduledFor.getTime() < Date.now() - 60_000) {
      ctx.addIssue({
        code: "custom",
        message: "scheduledFor must be in the future",
        path: ["scheduledFor"],
      });
    }
    if (d.publish && d.scheduledFor) {
      ctx.addIssue({
        code: "custom",
        message: "Cannot both publish immediately and schedule",
        path: ["publish"],
      });
    }
  });

export const updateAnnouncementSchema = z
  .object({
    title: nonEmpty.max(200).optional(),
    body: nonEmpty.max(50_000).optional(),
    isPinned: z.boolean().optional(),
    scheduledFor: z.coerce.date().optional().nullable(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: "At least one field is required",
  });

export const listAnnouncementsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(AnnouncementStatus).optional(),
  cohortId: uuid.optional(),
  pinnedOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export const announcementIdParamSchema = z.object({
  id: uuid,
});

export const cohortAnnouncementsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateAnnouncementInput = z.infer<typeof createAnnouncementSchema>;
export type UpdateAnnouncementInput = z.infer<typeof updateAnnouncementSchema>;
export type ListAnnouncementsQuery = z.infer<typeof listAnnouncementsQuerySchema>;
