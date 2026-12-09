import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { resolveApplicantPaperSelection } from "@/modules/intake/intake.selection";

const programId = "11111111-1111-4111-8111-111111111111";
const courseId = "22222222-2222-4222-8222-222222222222";

function createTx(program: unknown, courses: unknown[]) {
  return {
    program: { findFirst: vi.fn().mockResolvedValue(program) },
    programCourse: { findMany: vi.fn().mockResolvedValue(courses) },
  } as unknown as Prisma.TransactionClient;
}

describe("resolveApplicantPaperSelection", () => {
  it("resolves course IDs to persisted course-title snapshots", async () => {
    const tx = createTx(
      { id: programId },
      [{ courseId, course: { title: "Financial Accounting" } }],
    );

    await expect(
      resolveApplicantPaperSelection(tx, programId, [courseId]),
    ).resolves.toEqual([
      { courseId, paperName: "Financial Accounting" },
    ]);
  });

  it("rejects a programme that is not published and available", async () => {
    const tx = createTx(null, []);

    await expect(
      resolveApplicantPaperSelection(tx, programId, [courseId]),
    ).rejects.toMatchObject({ status: 400, code: "BAD_REQUEST" });
    expect(tx.program.findFirst).toHaveBeenCalledWith({
      where: { id: programId, status: "PUBLISHED", deletedAt: null },
      select: { id: true },
    });
  });

  it("rejects courses that do not belong to the selected programme", async () => {
    const tx = createTx(
      { id: programId },
      [],
    );

    await expect(
      resolveApplicantPaperSelection(tx, programId, [courseId]),
    ).rejects.toMatchObject({ status: 400, code: "BAD_REQUEST" });
    expect(tx.programCourse.findMany).toHaveBeenCalledWith({
      where: {
        programId,
        courseId: { in: [courseId] },
        course: { status: "PUBLISHED", deletedAt: null },
      },
      select: { courseId: true, course: { select: { title: true } } },
    });
  });
});
