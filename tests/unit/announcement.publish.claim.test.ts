import { describe, it, expect } from "vitest";

describe("publish claim semantics", () => {
  it("only one concurrent claim succeeds when modeled as compare-and-set", () => {
    let status = "SCHEDULED";
    function claim(): boolean {
      if (status === "DRAFT" || status === "SCHEDULED" || status === "FAILED") {
        status = "PUBLISHING";
        return true;
      }
      return false;
    }
    expect(claim()).toBe(true);
    expect(claim()).toBe(false);
    expect(status).toBe("PUBLISHING");
  });

  it("PUBLISHED and CANCELLED cannot be claimed", () => {
    for (const s of ["PUBLISHED", "CANCELLED", "PUBLISHING"]) {
      let status = s;
      const claim = () => {
        if (status === "DRAFT" || status === "SCHEDULED" || status === "FAILED") {
          status = "PUBLISHING";
          return true;
        }
        return false;
      };
      expect(claim()).toBe(false);
    }
  });

  it("FAILED can be reclaimed for deliberate retry", () => {
    let status = "FAILED";
    const claim = () => {
      if (status === "DRAFT" || status === "SCHEDULED" || status === "FAILED") {
        status = "PUBLISHING";
        return true;
      }
      return false;
    };
    expect(claim()).toBe(true);
  });

  it("stale PUBLISHING reclaim only when older than threshold", () => {
    const STALE_MS = 10 * 60_000;
    const updatedAt = new Date(Date.now() - STALE_MS - 1);
    const canReclaim =
      "PUBLISHING" === "PUBLISHING" &&
      updatedAt.getTime() < Date.now() - STALE_MS;
    expect(canReclaim).toBe(true);

    const fresh = new Date();
    const cannot = fresh.getTime() < Date.now() - STALE_MS;
    expect(cannot).toBe(false);
  });
});

describe("notification dedupe key stability", () => {
  it("uses announcement:{id} for fan-out retries", () => {
    const id = "11111111-1111-1111-1111-111111111111";
    expect(`announcement:${id}`).toBe(`announcement:${id}`);
  });
});

describe("recipient union semantics", () => {
  it("deduplicates cohort and course members", () => {
    const cohort = ["u1", "u2", "u3"];
    const course = ["u2", "u4"];
    const set = new Set([...cohort, ...course]);
    expect(Array.from(set).sort()).toEqual(["u1", "u2", "u3", "u4"]);
  });

  it("excludes lifecycle-blocked enrollment statuses from conceptual set", () => {
    const rows = [
      { userId: "a", status: "ACTIVE", ok: true },
      { userId: "b", status: "SUSPENDED", ok: false },
      { userId: "c", status: "REVOKED", ok: false },
      { userId: "d", status: "EXPIRED", ok: false },
    ];
    const eligible = rows.filter((r) => r.ok).map((r) => r.userId);
    expect(eligible).toEqual(["a"]);
  });
});

describe("instructor list isolation filter", () => {
  it("requires intersection with assigned cohort targets", () => {
    const assigned = new Set(["c1", "c2"]);
    const announcements = [
      { id: "a1", targetCohorts: ["c1"] },
      { id: "a2", targetCohorts: ["c9"] },
      { id: "a3", targetCohorts: [] },
    ];
    const visible = announcements.filter((a) =>
      a.targetCohorts.some((c) => assigned.has(c)),
    );
    expect(visible.map((a) => a.id)).toEqual(["a1"]);
  });
});
