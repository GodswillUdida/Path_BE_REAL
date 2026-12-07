import { z } from "zod";

const uuid = z.string().uuid();

export const sessionIdParam = z.object({ sessionId: uuid });
export const requestIdParam = z.object({ id: uuid });
export const attendanceIdParam = z.object({ attendanceId: uuid });

export const manualSheetSchema = z.object({
  entries: z
    .array(
      z.object({
        userId: uuid,
        present: z.boolean(),
      }),
    )
    .min(1)
    .max(500),
});

export const qrTokenSchema = z.object({
  token: z.string().min(16).max(200),
});

export const excuseSchema = z.object({
  sessionId: uuid,
  timing: z.enum(["ADVANCE", "RETRO"]).default("RETRO"),
  reasonCategory: z.string().trim().min(1).max(100),
  explanation: z.string().trim().max(5000).optional(),
  evidenceUrl: z.string().url().max(2000).optional(),
});

export const reviewExcuseSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  reason: z.string().trim().max(1000).optional(),
});

export const correctionSchema = z.object({
  attendanceId: uuid,
  explanation: z.string().trim().min(1).max(5000),
  evidenceUrl: z.string().url().max(2000).optional(),
});

export const reviewCorrectionSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  newOutcome: z
    .enum(["PRESENT", "LATE", "LEFT_EARLY", "ABSENT", "EXCUSED", "UNVERIFIED"])
    .optional(),
  reason: z.string().trim().max(1000).optional(),
});

export const listMineQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
