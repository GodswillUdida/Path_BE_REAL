import { beforeEach, describe, expect, it, vi } from "vitest";

const repoMock = vi.hoisted(() => ({
  findSessionForAttendance: vi.fn(),
  listSessionAttendance: vi.fn(),
  findExcuse: vi.fn(),
  findCorrection: vi.fn(),
}));

const accessMock = vi.hoisted(() => ({
  requireCohortManage: vi.fn(),
  requireCommunityAccess: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/modules/attendance/attendance.repo", () => repoMock);
vi.mock("@/modules/community/community.access", () => accessMock);
vi.mock("@/modules/notifications/notification.service", () => ({
  createNotification: vi.fn(),
}));

import { getSessionAttendance, reviewExcuse, reviewCorrection } from "@/modules/attendance/attendance.service";

const session = (cohortIds: string[], hostId = "someone-else") => ({
  id: "session-1",
  hostId,
  cohorts: cohortIds.map((cohortId) => ({ cohortId })),
  it("does not allow instructors to review excuse requests", async () => {
    await expect(
      reviewExcuse(
        { id: "instructor-1", role: "instructor" },
        "excuse-1",
        "APPROVED",
      ),
    ).rejects.toThrow("Only administrators can review attendance excuse requests");

    expect(repoMock.findExcuse).not.toHaveBeenCalled();
  });

  it("does not allow instructors to review attendance corrections", async () => {
    await expect(
      reviewCorrection(
        { id: "instructor-1", role: "instructor" },
        "correction-1",
        "APPROVED",
        "PRESENT",
      ),
    ).rejects.toThrow("Only administrators can review attendance correction requests");

    expect(repoMock.findCorrection).not.toHaveBeenCalled();
  });

});

describe("attendance management authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    repoMock.findSessionForAttendance.mockResolvedValue(session(["cohort-a"]));
    repoMock.listSessionAttendance.mockResolvedValue([]);
    accessMock.requireCohortManage.mockResolvedValue(undefined);
  });

  it.each(["admin", "superadmin"])(
    "%s can manage attendance across cohorts without instructor assignments",
    async (role) => {
      repoMock.findSessionForAttendance.mockResolvedValue(
        session(["cohort-a", "cohort-b"]),
      );

      await expect(
        getSessionAttendance({ id: "staff-1", role }, "session-1"),
      ).resolves.toEqual({ data: [], meta: { summary: expect.anything() } });

      expect(accessMock.requireCohortManage).not.toHaveBeenCalled();
      expect(repoMock.listSessionAttendance).toHaveBeenCalledWith({}, "session-1");
    },
  );

  it("allows an instructor only when assigned to every cohort linked to the session", async () => {
    repoMock.findSessionForAttendance.mockResolvedValue(
      session(["cohort-a", "cohort-b"]),
    );

    await getSessionAttendance(
      { id: "instructor-1", role: "instructor" },
      "session-1",
    );

    expect(accessMock.requireCohortManage).toHaveBeenNthCalledWith(
      1,
      {},
      { id: "instructor-1", role: "instructor" },
      "cohort-a",
    );
    expect(accessMock.requireCohortManage).toHaveBeenNthCalledWith(
      2,
      {},
      { id: "instructor-1", role: "instructor" },
      "cohort-b",
    );
    expect(repoMock.listSessionAttendance).toHaveBeenCalledOnce();
  });

  it("does not let session ownership bypass current cohort assignment", async () => {
    repoMock.findSessionForAttendance.mockResolvedValue(
      session(["cohort-a"], "instructor-1"),
    );
    accessMock.requireCohortManage.mockRejectedValueOnce(
      new Error("You cannot manage this cohort"),
    );

    await expect(
      getSessionAttendance(
        { id: "instructor-1", role: "instructor" },
        "session-1",
      ),
    ).rejects.toThrow("You cannot manage this cohort");

    expect(accessMock.requireCohortManage).toHaveBeenCalledOnce();
    expect(repoMock.listSessionAttendance).not.toHaveBeenCalled();
  });

  it("denies an instructor when any linked cohort is outside their assignment", async () => {
    repoMock.findSessionForAttendance.mockResolvedValue(
      session(["cohort-a", "cohort-b"]),
    );
    accessMock.requireCohortManage
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("You cannot manage this cohort"));

    await expect(
      getSessionAttendance(
        { id: "instructor-1", role: "instructor" },
        "session-1",
      ),
    ).rejects.toThrow("You cannot manage this cohort");

    expect(repoMock.listSessionAttendance).not.toHaveBeenCalled();
  });

  it("denies instructor management for sessions without cohort scope", async () => {
    repoMock.findSessionForAttendance.mockResolvedValue(session([]));

    await expect(
      getSessionAttendance(
        { id: "instructor-1", role: "instructor" },
        "session-1",
      ),
    ).rejects.toThrow("You cannot manage attendance for this session");

    expect(accessMock.requireCohortManage).not.toHaveBeenCalled();
    expect(repoMock.listSessionAttendance).not.toHaveBeenCalled();
  });
});
