import { z } from 'zod';
import { StudentStatus } from '@prisma/client';

export const registerStudentSchema = z.object({
  body: z.object({
    email: z.string().trim().toLowerCase().email(),
    name: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(7).max(30).optional(),
    studentCode: z.string().trim().min(2).max(64).optional(),
    cohortId: z.string().uuid().optional(),
  }),
});

export const updateStudentStatusSchema = z.object({
  params: z.object({
    id: z.string().uuid(),
  }),
  body: z.object({
    status: z.nativeEnum(StudentStatus),
    reason: z.string().trim().min(3).max(500),
  }),
});

export const listStudentsQuerySchema = z.object({
  query: z.object({
    status: z.nativeEnum(StudentStatus).optional(),
    cohortId: z.string().uuid().optional(),
    search: z.string().trim().max(100).optional(),
    cursorCreatedAt: z.string().datetime().optional(),
    cursorId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  }),
});

export const createImportBatchSchema = z.object({
  body: z.object({
    fileUrl: z.url(),
    cohortId: z.uuid().optional(),
    sendInvite: z.boolean().default(true),
  }),
});

export const importBatchParamsSchema = z.object({
  params: z.object({
    batchId: z.string().uuid(),
  }),
});

export const csvStudentRowSchema = z.object({
  email: z.email(),
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(30).optional().or(z.literal('')),
  studentCode: z.string().trim().max(64).optional().or(z.literal('')),
});