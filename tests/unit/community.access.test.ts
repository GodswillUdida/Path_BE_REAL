/**
 * Unit tests for community membership evaluation (pure, no DB).
 */

import { describe, it, expect } from "vitest";
import { evaluateMembership } from "@/modules/community/community.access";
import type { MembershipSnapshot } from "@/modules/community/community.types";

function baseSnap(over: Partial<MembershipSnapshot> = {}): MembershipSnapshot {
  return {
    userId: "u1",
    cohortId: "c1",
    memberStatus: "ACTIVE",
    memberExpiresAt: null,
    chatMutedUntil: null,
    profileStatus: "ACTIVE",
    isInstructor: false,
    cohortStatus: "ACTIVE",
    completionPolicy: "READ_ONLY",
    cohortEndsAt: null,
    cohortDeletedAt: null,
    ...over,
  };
}

describe("evaluateMembership", () => {
  it("allows staff full access without membership", () => {
    const d = evaluateMembership(
      baseSnap({ memberStatus: null, profileStatus: null }),
      { id: "admin", role: "admin" },
      "MANAGE",
    );
    expect(d.allowed).toBe(true);
    expect(d.canManage).toBe(true);
  });

  it("denies inactive StudentProfile", () => {
    const d = evaluateMembership(baseSnap({ profileStatus: "SUSPENDED" }), {
      id: "u1",
      role: "student",
    }, "PARTICIPATE");
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("PROFILE_INACTIVE");
  });

  it("denies SUSPENDED membership", () => {
    const d = evaluateMembership(baseSnap({ memberStatus: "SUSPENDED" }), {
      id: "u1",
      role: "student",
    }, "PARTICIPATE");
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("MEMBERSHIP_INACTIVE");
  });

  it("denies REMOVED membership", () => {
    const d = evaluateMembership(baseSnap({ memberStatus: "REMOVED" }), {
      id: "u1",
      role: "student",
    }, "READ");
    expect(d.allowed).toBe(false);
  });

  it("denies expired membership by expiresAt", () => {
    const d = evaluateMembership(
      baseSnap({ memberExpiresAt: new Date("2020-01-01") }),
      { id: "u1", role: "student" },
      "PARTICIPATE",
      new Date("2026-01-01"),
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("MEMBERSHIP_EXPIRED");
  });

  it("READ_ONLY allows READ after cohort ends", () => {
    const d = evaluateMembership(
      baseSnap({ cohortStatus: "COMPLETED", completionPolicy: "READ_ONLY" }),
      { id: "u1", role: "student" },
      "READ",
    );
    expect(d.allowed).toBe(true);
    expect(d.readOnly).toBe(true);
  });

  it("READ_ONLY blocks POST after cohort ends", () => {
    const d = evaluateMembership(
      baseSnap({ cohortStatus: "COMPLETED", completionPolicy: "READ_ONLY" }),
      { id: "u1", role: "student" },
      "POST",
    );
    expect(d.allowed).toBe(false);
  });

  it("CLOSED blocks all student access after completion", () => {
    const d = evaluateMembership(
      baseSnap({ cohortStatus: "COMPLETED", completionPolicy: "CLOSED" }),
      { id: "u1", role: "student" },
      "READ",
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("COHORT_CLOSED");
  });

  it("blocks unassigned instructor", () => {
    const d = evaluateMembership(baseSnap({ isInstructor: false }), {
      id: "i1",
      role: "instructor",
    }, "PARTICIPATE");
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("NOT_ASSIGNED_INSTRUCTOR");
  });

  it("allows assigned instructor to moderate", () => {
    const d = evaluateMembership(baseSnap({ isInstructor: true }), {
      id: "i1",
      role: "instructor",
    }, "MODERATE");
    expect(d.allowed).toBe(true);
    expect(d.canModerate).toBe(true);
  });

  it("blocks muted member from POST", () => {
    const d = evaluateMembership(
      baseSnap({ chatMutedUntil: new Date("2099-01-01") }),
      { id: "u1", role: "student" },
      "POST",
      new Date("2026-01-01"),
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("CHAT_MUTED");
  });

  it("denies cancelled cohort for non-staff", () => {
    const d = evaluateMembership(baseSnap({ cohortStatus: "CANCELLED" }), {
      id: "u1",
      role: "student",
    }, "READ");
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("COHORT_CLOSED");
  });

  it("denies deleted cohort", () => {
    const d = evaluateMembership(
      baseSnap({ cohortDeletedAt: new Date() }),
      { id: "u1", role: "student" },
      "READ",
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("COHORT_DELETED");
  });
});
