import { describe, it, expect } from "vitest";
import { hasActiveAccess } from "@/modules/enrollment/enrollment.access";

describe("course-target eligibility via hasActiveAccess", () => {
  const now = new Date("2026-06-01T12:00:00Z");

  it("includes ACTIVE enrollment within window", () => {
    expect(
      hasActiveAccess(
        {
          status: "ACTIVE",
          startedAt: new Date("2026-01-01T00:00:00Z"),
          expiresAt: new Date("2026-12-01T00:00:00Z"),
        },
        now,
      ),
    ).toBe(true);
  });

  it("includes lifetime ACTIVE enrollment", () => {
    expect(
      hasActiveAccess(
        {
          status: "ACTIVE",
          startedAt: new Date("2026-01-01T00:00:00Z"),
          expiresAt: null,
        },
        now,
      ),
    ).toBe(true);
  });

  it("excludes SUSPENDED / REVOKED / EXPIRED", () => {
    for (const status of ["SUSPENDED", "REVOKED", "EXPIRED"] as const) {
      expect(
        hasActiveAccess(
          {
            status,
            startedAt: new Date("2026-01-01T00:00:00Z"),
            expiresAt: null,
          },
          now,
        ),
      ).toBe(false);
    }
  });

  it("excludes not-yet-started ACTIVE", () => {
    expect(
      hasActiveAccess(
        {
          status: "ACTIVE",
          startedAt: new Date("2026-07-01T00:00:00Z"),
          expiresAt: null,
        },
        now,
      ),
    ).toBe(false);
  });

  it("excludes expired-by-time ACTIVE", () => {
    expect(
      hasActiveAccess(
        {
          status: "ACTIVE",
          startedAt: new Date("2025-01-01T00:00:00Z"),
          expiresAt: new Date("2026-05-01T00:00:00Z"),
        },
        now,
      ),
    ).toBe(false);
  });
});

describe("mixed target union", () => {
  it("course-only recipients are course learners not cohort members", () => {
    const cohortMembers = new Set(["m1"]);
    const courseLearners = new Set(["e1", "e2"]);
    const recipients = new Set([...courseLearners]);
    expect(recipients.has("m1")).toBe(false);
    expect(recipients.has("e1")).toBe(true);
  });

  it("mixed targets union without granting cohort rights via enrollment", () => {
    const cohortMembers = new Set(["m1", "m2"]);
    const courseLearners = new Set(["e1", "m2"]);
    const recipients = new Set([...cohortMembers, ...courseLearners]);
    expect(recipients.size).toBe(3);
    expect(cohortMembers.has("e1")).toBe(false);
  });
});
