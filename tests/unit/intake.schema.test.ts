import { describe, expect, it } from "vitest";
import { createApplicantSchema } from "@/modules/intake/intake.schema";

const programId = "11111111-1111-4111-8111-111111111111";
const courseId = "22222222-2222-4222-8222-222222222222";

const base = {
  fullName: "Ada Lovelace",
  email: "ada@example.test",
  phone: "+2348012345678",
  address: "12 Example Street, Lagos",
  programId,
  papers: [courseId],
};

describe("createApplicantSchema programme/course selection", () => {
  it("requires a programme and at least one course ID", () => {
    expect(createApplicantSchema.safeParse(base).success).toBe(true);
    expect(createApplicantSchema.safeParse({ ...base, programId: undefined }).success).toBe(false);
    expect(createApplicantSchema.safeParse({ ...base, papers: [] }).success).toBe(false);
  });

  it("rejects paper names instead of course IDs", () => {
    expect(
      createApplicantSchema.safeParse({ ...base, papers: ["Financial Accounting"] }).success,
    ).toBe(false);
  });

  it("rejects duplicate course selections", () => {
    expect(
      createApplicantSchema.safeParse({ ...base, papers: [courseId, courseId] }).success,
    ).toBe(false);
  });

  it("keeps cohortOfferId separate from the academic programme", () => {
    const result = createApplicantSchema.safeParse({
      ...base,
      cohortOfferId: "33333333-3333-4333-8333-333333333333",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.programId).toBe(programId);
      expect(result.data.cohortOfferId).toBe("33333333-3333-4333-8333-333333333333");
    }
  });
});
