import type { Prisma } from "@prisma/client";

/** Public/list select — NEVER includes joinUrl or passcode. */
export const liveSessionListSelect = {
  id: true,
  title: true,
  description: true,
  startsAt: true,
  endsAt: true,
  provider: true,
  status: true,
  listedPublicly: true,
  hostId: true,
  courseId: true,
  cancelledReason: true,
  recordingUrl: true,
  createdAt: true,
  updatedAt: true,
  cohorts: {
    select: {
      cohortId: true,
      cohort: { select: { id: true, name: true, slug: true } },
    },
  },
  host: {
    select: { id: true, name: true },
  },
} satisfies Prisma.LiveSessionSelect;

/** Authorized join payload — includes secrets. */
export const liveSessionJoinSelect = {
  ...liveSessionListSelect,
  joinUrl: true,
  passcode: true,
  fallbackJoinUrl: true,
  roomName: true,
} satisfies Prisma.LiveSessionSelect;

export const liveSessionDetailSelect = liveSessionJoinSelect;
