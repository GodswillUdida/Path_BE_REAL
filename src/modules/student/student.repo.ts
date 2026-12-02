import prisma from '@/lib/prisma';
import { Prisma, StudentStatus } from '@prisma/client';

export interface ListStudentsFilter {
  status?: StudentStatus;
  cohortId?: string;
  search?: string;
  cursorCreatedAt?: Date;
  cursorId?: string;
  limit: number;
}

export const studentRepo = {
  findById(id: string) {
    return prisma.studentProfile.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true, deletedAt: true } },
        cohortMemberships: {
          include: { cohort: { select: { id: true, name: true, slug: true, status: true } } },
        },
      },
    });
  },

  findByUserId(userId: string) {
    return prisma.studentProfile.findUnique({
      where: { userId },
      include: {
        cohortMemberships: {
          where: { status: 'ACTIVE' },
          include: {
            cohort: { select: { id: true, name: true, slug: true, startsAt: true, endsAt: true } },
          },
        },
      },
    });
  },

  async listCursor(filter: ListStudentsFilter) {
    const where: Prisma.StudentProfileWhereInput = {
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.cohortId
        ? { cohortMemberships: { some: { cohortId: filter.cohortId } } }
        : {}),
      ...(filter.search
        ? {
            OR: [
              { studentCode: { contains: filter.search, mode: 'insensitive' } },
              { user: { name: { contains: filter.search, mode: 'insensitive' } } },
              { user: { email: { contains: filter.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
      ...(filter.cursorCreatedAt && filter.cursorId
        ? {
            OR: [
              { registeredAt: { lt: filter.cursorCreatedAt } },
              {
                registeredAt: filter.cursorCreatedAt,
                id: { lt: filter.cursorId },
              },
            ],
          }
        : {}),
    };

    const rows = await prisma.studentProfile.findMany({
      where,
      take: filter.limit + 1,
      orderBy: [{ registeredAt: 'desc' }, { id: 'desc' }],
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
      },
    });

    const hasMore = rows.length > filter.limit;
    const items = hasMore ? rows.slice(0, filter.limit) : rows;
    const last = items[items.length - 1];

    return {
      items,
      nextCursor: hasMore && last
        ? { cursorCreatedAt: last.registeredAt.toISOString(), cursorId: last.id }
        : null,
    };
  },

  findImportBatch(batchId: string) {
    return prisma.studentImportBatch.findUnique({
      where: { id: batchId },
      include: {
        uploadedBy: { select: { id: true, name: true, email: true } },
      },
    });
  },
};