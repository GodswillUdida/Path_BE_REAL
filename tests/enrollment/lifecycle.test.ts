/**
 * Phase 2 enrollment lifecycle unit tests.
 * Pure transition logic + access helpers (no DB required).
 */
import { describe, it, expect } from "vitest";
import { hasActiveAccess, isLifecycleBlocked } from "../../src/modules/enrollment/enrollment.access";
import { computeNextExpiry } from "../../src/modules/enrollment/enrollment.commands";
import { assertOverrideDuration, MAX_OVERRIDE_MS } from "../../src/modules/access/access.policy";

describe("hasActiveAccess", () => {
  const now = new Date("2026-06-15T12:00:00Z");

  it("grants ACTIVE with future expiry", () => {
    expect(
      hasActiveAccess(
        { status: "ACTIVE", startedAt: new Date("2026-01-01"), expiresAt: new Date("2026-12-01") },
        now,
      ),
    ).toBe(true);
  });

  it("grants ACTIVE lifetime (null expiry)", () => {
    expect(
      hasActiveAccess({ status: "ACTIVE", startedAt: new Date("2026-01-01"), expiresAt: null }, now),
    ).toBe(true);
  });

  it("denies EXPIRED status", () => {
    expect(
      hasActiveAccess(
        { status: "EXPIRED", startedAt: new Date("2026-01-01"), expiresAt: new Date("2026-05-01") },
        now,
      ),
    ).toBe(false);
  });

  it("denies SUSPENDED even with future expiry", () => {
    expect(
      hasActiveAccess(
        { status: "SUSPENDED", startedAt: new Date("2026-01-01"), expiresAt: new Date("2026-12-01") },
        now,
      ),
    ).toBe(false);
  });

  it("denies REVOKED", () => {
    expect(
      hasActiveAccess(
        { status: "REVOKED", startedAt: new Date("2026-01-01"), expiresAt: null },
        now,
      ),
    ).toBe(false);
  });

  it("denies ACTIVE when expiresAt has passed", () => {
    expect(
      hasActiveAccess(
        { status: "ACTIVE", startedAt: new Date("2026-01-01"), expiresAt: new Date("2026-06-01") },
        now,
      ),
    ).toBe(false);
  });
});

describe("isLifecycleBlocked", () => {
  it("blocks SUSPENDED and REVOKED only", () => {
    expect(isLifecycleBlocked("SUSPENDED")).toBe(true);
    expect(isLifecycleBlocked("REVOKED")).toBe(true);
    expect(isLifecycleBlocked("ACTIVE")).toBe(false);
    expect(isLifecycleBlocked("EXPIRED")).toBe(false);
  });
});

describe("computeNextExpiry", () => {
  const now = new Date("2026-06-15T12:00:00Z");

  it("never shortens lifetime", () => {
    const existing = { id: "1", status: "ACTIVE" as const, expiresAt: null };
    expect(computeNextExpiry(existing, { kind: "days", days: 30 }, now)).toBeNull();
  });

  it("extends from later of now and current expiry", () => {
    const existing = {
      id: "1",
      status: "ACTIVE" as const,
      expiresAt: new Date("2026-09-15T12:00:00Z"),
    };
    const next = computeNextExpiry(existing, { kind: "days", days: 30 }, now);
    expect(next?.toISOString()).toBe("2026-10-15T12:00:00.000Z");
  });

  it("extends from now when current expiry is past", () => {
    const existing = {
      id: "1",
      status: "EXPIRED" as const,
      expiresAt: new Date("2026-05-01T12:00:00Z"),
    };
    const next = computeNextExpiry(existing, { kind: "days", days: 30 }, now);
    expect(next?.toISOString()).toBe("2026-07-15T12:00:00.000Z");
  });
});

describe("assertOverrideDuration", () => {
  it("allows up to 24h", () => {
    const created = new Date();
    const expires = new Date(created.getTime() + MAX_OVERRIDE_MS);
    expect(() => assertOverrideDuration(expires, created)).not.toThrow();
  });

  it("rejects over 24h", () => {
    const created = new Date();
    const expires = new Date(created.getTime() + MAX_OVERRIDE_MS + 1000);
    expect(() => assertOverrideDuration(expires, created)).toThrow(/24h/);
  });

  it("rejects past expiry", () => {
    const created = new Date();
    const expires = new Date(created.getTime() - 1000);
    expect(() => assertOverrideDuration(expires, created)).toThrow(/future/);
  });
});
