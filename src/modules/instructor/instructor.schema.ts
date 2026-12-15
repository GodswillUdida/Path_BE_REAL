import { z } from "zod";
import { CohortMemberStatus, LiveSessionStatus } from "@prisma/client";

const uuid = z.string().uuid();
const search = z.string().trim().max(100).optional();

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search,
});

export const listCohortStudentsQuerySchema = listQuerySchema.extend({
  status: z.nativeEnum(CohortMemberStatus).optional(),
});

export const listSessionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  status: z.nativeEnum(LiveSessionStatus).optional(),
}).refine((value) => !value.from || !value.to || value.from <= value.to, {
  message: "from must be before or equal to to",
  path: ["to"],
});

export const idParamSchema = z.object({ id: uuid });
export const studentIdParamSchema = z.object({ studentId: uuid });

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  profileImage: z.string().url().max(2000).optional().nullable(),
}).refine((value) => Object.keys(value).length > 0, {
  message: "At least one profile field is required",
});

export type ListQuery = z.infer<typeof listQuerySchema>;
export type ListCohortStudentsQuery = z.infer<typeof listCohortStudentsQuerySchema>;
export type ListSessionsQuery = z.infer<typeof listSessionsQuerySchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
