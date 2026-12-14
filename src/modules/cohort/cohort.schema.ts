
import { z } from "zod";
import {
  CohortMemberStatus,
  CohortStatus,
  LearningMode,
} from "@prisma/client";

// -----------------------------------------------------------------------------
// Shared primitives
// -----------------------------------------------------------------------------

const uuidSchema = z.string().uuid();

const nameSchema = z.string().trim().min(1).max(200);

const slugSchema = z
  .string()
  .trim()
  .min(2)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: "Slug must be lowercase kebab-case",
  });

const dateSchema = z.coerce.date();

const optionalNullableDateSchema = dateSchema.optional().nullable();

// -----------------------------------------------------------------------------
// Shared validation helpers
// -----------------------------------------------------------------------------

function validateDateRange<
  T extends {
    startsAt?: Date | null;
    endsAt?: Date | null;
    opensAt?: Date | null;
    closesAt?: Date | null;
  },
>(
  data: T,
  ctx: z.RefinementCtx,
  startKey: "startsAt" | "opensAt",
  endKey: "endsAt" | "closesAt",
) {
  const start = data[startKey];
  const end = data[endKey];

  if (start && end && end < start) {
    ctx.addIssue({
      code: "custom",
      message: `${endKey} must be on or after ${startKey}`,
      path: [endKey],
    });
  }
}

function requireAtLeastOneField<T extends z.ZodRawShape>(
  schema: z.ZodObject<T>,
) {
  return schema.refine((data) => Object.keys(data).length > 0, {
    message: "At least one field is required",
  });
}

// -----------------------------------------------------------------------------
// Cohorts
// -----------------------------------------------------------------------------

const cohortFields = {
  name: nameSchema,
  slug: slugSchema.optional(),
  description: z.string().trim().max(5000).optional().nullable(),
  centre: z.string().trim().max(200).optional().nullable(),
  learningMode: z.nativeEnum(LearningMode).default(LearningMode.PHYSICAL),
  startsAt: optionalNullableDateSchema,
  endsAt: optionalNullableDateSchema,
  capacity: z.number().int().positive().optional().nullable(),
} satisfies z.ZodRawShape;

const cohortObjectSchema = z.object(cohortFields);

export const createCohortSchema = cohortObjectSchema.superRefine(
  (data, ctx) => {
    validateDateRange(data, ctx, "startsAt", "endsAt");
  },
);

const updateCohortObjectSchema = cohortObjectSchema
  .partial()
  .omit({ learningMode: true })
  .extend({
    learningMode: z.nativeEnum(LearningMode).optional(),
  });

export const updateCohortSchema = requireAtLeastOneField(
  updateCohortObjectSchema,
).superRefine((data, ctx) => {
  validateDateRange(data, ctx, "startsAt", "endsAt");
});

export const transitionCohortSchema = z.object({
  status: z.enum([
    CohortStatus.DRAFT,
    CohortStatus.UPCOMING,
    CohortStatus.ACTIVE,
    CohortStatus.COMPLETED,
    CohortStatus.ARCHIVED,
    CohortStatus.CANCELLED,
  ]),
  reason: z.string().trim().max(500).optional(),
});

export const listCohortsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(CohortStatus).optional(),
  search: z.string().trim().max(100).optional(),
  centre: z.string().trim().max(200).optional(),
  includeDeleted: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
});

export const addCohortCourseSchema = z.object({
  courseId: uuidSchema,
});

// -----------------------------------------------------------------------------
// Cohort offers
// -----------------------------------------------------------------------------

const cohortOfferFields = {
  name: nameSchema,
  price: z.coerce.number().nonnegative(),
  currency: z.string().trim().length(3).default("NGN"),
  includesCourseAccess: z.boolean().default(true),
  bonusDays: z.number().int().min(0).max(3650).default(0),
  opensAt: optionalNullableDateSchema,
  closesAt: optionalNullableDateSchema,
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
} satisfies z.ZodRawShape;

const cohortOfferObjectSchema = z.object(cohortOfferFields);

export const createCohortOfferSchema = cohortOfferObjectSchema.superRefine(
  (data, ctx) => {
    validateDateRange(data, ctx, "opensAt", "closesAt");
  },
);

const updateCohortOfferObjectSchema = cohortOfferObjectSchema
  .partial()
  .extend({
    currency: z.string().trim().length(3).optional(),
    includesCourseAccess: z.boolean().optional(),
    bonusDays: z.number().int().min(0).max(3650).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  });

export const updateCohortOfferSchema = requireAtLeastOneField(
  updateCohortOfferObjectSchema,
).superRefine((data, ctx) => {
  validateDateRange(data, ctx, "opensAt", "closesAt");
});

// -----------------------------------------------------------------------------
// Cohort membership
// -----------------------------------------------------------------------------

export const grantMemberSchema = z.object({
  userId: uuidSchema,

  /**
   * null = permanent (no expiry)
   * omitted = default cohort.endsAt
   */
  expiresAt: optionalNullableDateSchema,

  reason: z.string().trim().min(1).max(500),
});

export const memberStatusSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export const assignInstructorSchema = z.object({
  userId: uuidSchema,
});

// -----------------------------------------------------------------------------
// Cohort discovery
// -----------------------------------------------------------------------------

export const discoveryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  centre: z.string().trim().max(200).optional(),
  learningMode: z.nativeEnum(LearningMode).optional(),
});

// -----------------------------------------------------------------------------
// Inferred types
// -----------------------------------------------------------------------------

export type CreateCohortInput = z.infer<typeof createCohortSchema>;
export type UpdateCohortInput = z.infer<typeof updateCohortSchema>;
export type TransitionCohortInput = z.infer<typeof transitionCohortSchema>;
export type ListCohortsQuery = z.infer<typeof listCohortsQuerySchema>;

export type CreateCohortOfferInput = z.infer<
  typeof createCohortOfferSchema
>;
export type UpdateCohortOfferInput = z.infer<
  typeof updateCohortOfferSchema
>;

export type GrantMemberInput = z.infer<typeof grantMemberSchema>;
