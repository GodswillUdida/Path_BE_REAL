import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  course: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn() },
  cohort: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn() },
  cohortMember: { findMany: vi.fn(), count: vi.fn() },
  enrollment: { findMany: vi.fn(), count: vi.fn() },
  user: { findFirst: vi.fn() },
  liveSession: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn() },
  studentProfile: { count: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ default: prismaMock }));

import * as instructorRepo from "@/modules/instructor/instructor.repo";

describe("instructor workspace data scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.course.findMany.mockResolvedValue([]);
    prismaMock.course.findFirst.mockResolvedValue(null);
    prismaMock.course.count.mockResolvedValue(0);
    prismaMock.cohort.findMany.mockResolvedValue([]);
    prismaMock.cohort.findFirst.mockResolvedValue(null);
    prismaMock.cohort.count.mockResolvedValue(0);
    prismaMock.cohortMember.findMany.mockResolvedValue([]);
    prismaMock.cohortMember.count.mockResolvedValue(0);
    prismaMock.enrollment.findMany.mockResolvedValue([]);
    prismaMock.enrollment.count.mockResolvedValue(0);
    prismaMock.user.findFirst.mockResolvedValue(null);
    prismaMock.liveSession.findMany.mockResolvedValue([]);
    prismaMock.liveSession.findFirst.mockResolvedValue(null);
    prismaMock.liveSession.count.mockResolvedValue(0);
    prismaMock.studentProfile.count.mockResolvedValue(0);
  });

  it("returns all non-deleted courses to staff without assignment predicates", async () => {
    await instructorRepo.listAssignedCourses("admin-1", { skip: 0, take: 20 }, "all");
    const where = prismaMock.course.findMany.mock.calls[0][0].where;
    expect(where.deletedAt).toBeNull();
    expect(where.AND).toEqual([]);
  });

  it("keeps course lists assignment-scoped for instructors", async () => {
    await instructorRepo.listAssignedCourses("instructor-1", { skip: 0, take: 20 }, "assigned");
    const where = prismaMock.course.findMany.mock.calls[0][0].where;
    expect(where.AND[0].OR).toBeDefined();
  });

  it("returns all non-deleted cohorts to staff", async () => {
    await instructorRepo.listAssignedCohorts("admin-1", { skip: 0, take: 20 }, "all");
    const where = prismaMock.cohort.findMany.mock.calls[0][0].where;
    expect(where.deletedAt).toBeNull();
    expect(where.instructors).toBeUndefined();
  });

  it("keeps cohort lists assignment-scoped for instructors", async () => {
    await instructorRepo.listAssignedCohorts("instructor-1", { skip: 0, take: 20 }, "assigned");
    const where = prismaMock.cohort.findMany.mock.calls[0][0].where;
    expect(where.instructors).toEqual({ some: { userId: "instructor-1" } });
  });

  it("does not restrict staff session lists to assigned cohorts", async () => {
    await instructorRepo.listAssignedSessions("admin-1", { skip: 0, take: 20 }, "all");
    const where = prismaMock.liveSession.findMany.mock.calls[0][0].where;
    expect(where.cohorts).toBeUndefined();
  });

  it("keeps instructor session lists assigned-cohort scoped", async () => {
    await instructorRepo.listAssignedSessions("instructor-1", { skip: 0, take: 20 }, "assigned");
    const where = prismaMock.liveSession.findMany.mock.calls[0][0].where;
    expect(where.cohorts).toBeDefined();
  });

  it("returns a requested student without assignment predicates for staff", async () => {
    await instructorRepo.findAssignedStudent("admin-1", "student-1", "all");
    const where = prismaMock.user.findFirst.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ studentProfile: { isNot: null } }, { enrollments: { some: {} } }]);
  });

  it("does not return an unassigned student to an instructor", async () => {
    await instructorRepo.findAssignedStudent("instructor-1", "student-1", "assigned");
    const where = prismaMock.user.findFirst.mock.calls[0][0].where;
    expect(where.OR).toBeDefined();
  });
});
