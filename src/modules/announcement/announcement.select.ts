import type { Prisma } from "@prisma/client";

export const announcementListSelect = {
  id: true,
  title: true,
  body: true,
  audience: true,
  status: true,
  sendEmail: true,
  isPinned: true,
  scheduledFor: true,
  publishedAt: true,
  recipientCount: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
  targets: {
    select: {
      id: true,
      cohortId: true,
      courseId: true,
    },
  },
} satisfies Prisma.AnnouncementSelect;

export const announcementDetailSelect = {
  ...announcementListSelect,
  lastError: true,
  deletedAt: true,
  createdBy: {
    select: { id: true, name: true, email: true },
  },
} satisfies Prisma.AnnouncementSelect;
