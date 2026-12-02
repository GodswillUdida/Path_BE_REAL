/**
 * Pure unit tests for access policy capability helpers.
 * Course/cohort DB paths are covered in integration tests separately.
 */
import { describe, it, expect } from "vitest";
import {
  canManageEnrollment,
  canSuspendCohortMember,
  canCreateAccessOverride,
  canManageCohortOperations,
  assertOverrideDuration,
  MAX_OVERRIDE_MS,
} from "../../src/modules/access/access.policy";

describe("canManageEnrollment", () => {
  it("allows admin/superadmin all actions", () => {
    expect(canManageEnrollment({ id: "1", role: "admin" }, "suspend")).toBe(true);
    expect(canManageEnrollment({ id: "1", role: "superadmin" }, "revoke")).toBe(true);
  });

  it("allows support view only", () => {
    expect(canManageEnrollment({ id: "1", role: "support" }, "view")).toBe(true);
    expect(canManageEnrollment({ id: "1", role: "support" }, "suspend")).toBe(false);
  });

  it("denies instructor enrollment lifecycle", () => {
    expect(canManageEnrollment({ id: "1", role: "instructor" }, "grant")).toBe(false);
    expect(canManageEnrollment({ id: "1", role: "instructor" }, "suspend")).toBe(false);
    expect(canManageEnrollment({ id: "1", role: "instructor" }, "revoke")).toBe(false);
  });
});

describe("canSuspendCohortMember", () => {
  it("allows assigned instructor", () => {
    expect(canSuspendCohortMember({ id: "1", role: "instructor" }, true)).toBe(true);
  });

  it("denies unassigned instructor", () => {
    expect(canSuspendCohortMember({ id: "1", role: "instructor" }, false)).toBe(false);
  });

  it("allows admin regardless of assignment", () => {
    expect(canSuspendCohortMember({ id: "1", role: "admin" }, false)).toBe(true);
  });
});

describe("canManageCohortOperations", () => {
  it("requires instructor assignment", () => {
    expect(canManageCohortOperations({ id: "1", role: "instructor" }, false)).toBe(false);
    expect(canManageCohortOperations({ id: "1", role: "instructor" }, true)).toBe(true);
  });
});

describe("canCreateAccessOverride", () => {
  it("admin only", () => {
    expect(canCreateAccessOverride({ role: "admin" })).toBe(true);
    expect(canCreateAccessOverride({ role: "instructor" })).toBe(false);
  });
});

describe("assertOverrideDuration", () => {
  it("allows up to 24h", () => {
    const created = new Date();
    const expires = new Date(created.getTime() + MAX_OVERRIDE_MS);
    expect(() => assertOverrideDuration(expires, created)).not.toThrow();
  });

  it("rejects over 24h and past", () => {
    const created = new Date();
    expect(() =>
      assertOverrideDuration(new Date(created.getTime() + MAX_OVERRIDE_MS + 1), created),
    ).toThrow(/24h/);
    expect(() => assertOverrideDuration(new Date(created.getTime() - 1), created)).toThrow(
      /future/,
    );
  });
});
