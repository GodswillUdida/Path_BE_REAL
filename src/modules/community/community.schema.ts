import { z } from "zod";

export const cohortIdParamSchema = z.object({
  cohortId: z.string().uuid(),
});

export type CohortIdParam = z.infer<typeof cohortIdParamSchema>;
