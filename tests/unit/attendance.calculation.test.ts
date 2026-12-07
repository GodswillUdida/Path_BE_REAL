import { describe, it, expect } from "vitest";
import {
  calculateAttendedDuration,
  deriveOutcome,
  computeAttendancePercentage,
} from "@/modules/attendance/attendance.calculation";

const start = new Date("2026-06-01T10:00:00Z");
const end = new Date("2026-06-01T12:00:00Z");

describe("calculateAttendedDuration", () => {
  it("sums multiple non-overlapping intervals", () => {
    const r = calculateAttendedDuration(
      [
        { type: "CHECK_IN", occurredAt: new Date("2026-06-01T10:00:00Z") },
        { type: "CHECK_OUT", occurredAt: new Date("2026-06-01T10:30:00Z") },
        { type: "CHECK_IN", occurredAt: new Date("2026-06-01T11:00:00Z") },
        { type: "CHECK_OUT", occurredAt: new Date("2026-06-01T12:00:00Z") },
      ],
      start,
      end,
    );
    expect(r.attendedSeconds).toBe(90 * 60);
    expect(r.openInterval).toBe(false);
  });

  it("does not count gap between intervals as attended", () => {
    const r = calculateAttendedDuration(
      [
        { type: "CHECK_IN", occurredAt: new Date("2026-06-01T10:00:00Z") },
        { type: "CHECK_OUT", occurredAt: new Date("2026-06-01T10:10:00Z") },
        { type: "CHECK_IN", occurredAt: new Date("2026-06-01T11:50:00Z") },
        { type: "CHECK_OUT", occurredAt: new Date("2026-06-01T12:00:00Z") },
      ],
      start,
      end,
    );
    expect(r.attendedSeconds).toBe(20 * 60);
  });

  it("merges overlapping intervals", () => {
    const r = calculateAttendedDuration(
      [
        { type: "PROVIDER_JOIN", occurredAt: new Date("2026-06-01T10:00:00Z") },
        { type: "PROVIDER_JOIN", occurredAt: new Date("2026-06-01T10:05:00Z") },
        { type: "PROVIDER_LEAVE", occurredAt: new Date("2026-06-01T11:00:00Z") },
        { type: "PROVIDER_LEAVE", occurredAt: new Date("2026-06-01T11:10:00Z") },
      ],
      start,
      end,
    );
    expect(r.attendedSeconds).toBe(60 * 60);
  });

  it("flags open interval when missing check-out", () => {
    const r = calculateAttendedDuration(
      [{ type: "CHECK_IN", occurredAt: new Date("2026-06-01T10:00:00Z") }],
      start,
      end,
    );
    expect(r.openInterval).toBe(true);
    expect(r.attendedSeconds).toBe(120 * 60);
  });

  it("ignores orphan leave", () => {
    const r = calculateAttendedDuration(
      [{ type: "CHECK_OUT", occurredAt: new Date("2026-06-01T11:00:00Z") }],
      start,
      end,
    );
    expect(r.attendedSeconds).toBe(0);
  });
});

describe("deriveOutcome", () => {
  const base = {
    sessionStartsAt: start,
    sessionEndsAt: end,
    policy: {
      attendanceRequired: false,
      minAttendanceRatio: 0.75,
      lateGraceMinutes: 15,
      earlyLeaveGraceMinutes: 10,
      missingCheckoutGraceMinutes: 30,
      studentCorrectionWindowHours: 48,
      instructorExceptionWindowDays: 7,
      qrTokenTtlMinutes: 30,
      autoFinalizeEnabled: true,
      autoCalculateEnabled: true,
    },
  };

  it("qualifies at exact 75% threshold (90 min of 120)", () => {
    const o = deriveOutcome({
      ...base,
      attendedSeconds: 90 * 60,
      firstCheckInAt: start,
      lastCheckOutAt: new Date("2026-06-01T11:30:00Z"),
      openInterval: false,
      excused: false,
      now: new Date("2026-06-01T13:00:00Z"),
    });
    expect(o.qualifies).toBe(true);
    expect(o.requiredSeconds).toBe(90 * 60);
  });

  it("does not qualify below threshold", () => {
    const o = deriveOutcome({
      ...base,
      attendedSeconds: 45 * 60,
      firstCheckInAt: start,
      lastCheckOutAt: new Date("2026-06-01T10:45:00Z"),
      openInterval: false,
      excused: false,
      now: new Date("2026-06-01T13:00:00Z"),
    });
    expect(o.qualifies).toBe(false);
  });

  it("late arrival can still qualify by duration", () => {
    const o = deriveOutcome({
      ...base,
      attendedSeconds: 100 * 60,
      firstCheckInAt: new Date("2026-06-01T10:30:00Z"),
      lastCheckOutAt: end,
      openInterval: false,
      excused: false,
      now: new Date("2026-06-01T13:00:00Z"),
    });
    expect(o.qualifies).toBe(true);
    expect(o.outcome).toBe("LATE");
    expect(o.lateBySeconds).toBeGreaterThan(0);
  });

  it("excused returns EXCUSED and does not qualify as attended", () => {
    const o = deriveOutcome({
      ...base,
      attendedSeconds: 0,
      firstCheckInAt: null,
      lastCheckOutAt: null,
      openInterval: false,
      excused: true,
    });
    expect(o.outcome).toBe("EXCUSED");
    expect(o.qualifies).toBe(false);
  });

  it("missing check-out after grace is UNVERIFIED not ABSENT", () => {
    const o = deriveOutcome({
      ...base,
      attendedSeconds: 120 * 60,
      firstCheckInAt: start,
      lastCheckOutAt: null,
      openInterval: true,
      excused: false,
      now: new Date("2026-06-01T13:00:00Z"),
    });
    expect(o.outcome).toBe("UNVERIFIED");
  });

  it("no evidence after session ends is ABSENT", () => {
    const o = deriveOutcome({
      ...base,
      attendedSeconds: 0,
      firstCheckInAt: null,
      lastCheckOutAt: null,
      openInterval: false,
      excused: false,
      now: new Date("2026-06-01T13:00:00Z"),
    });
    expect(o.outcome).toBe("ABSENT");
  });
});

describe("computeAttendancePercentage", () => {
  it("excludes excused from denominator", () => {
    const s = computeAttendancePercentage([
      { outcome: "PRESENT" },
      { outcome: "PRESENT" },
      { outcome: "ABSENT" },
      { outcome: "EXCUSED" },
      { outcome: "EXCUSED" },
    ]);
    expect(s.qualified).toBe(2);
    expect(s.denominator).toBe(3);
    expect(s.excused).toBe(2);
    expect(s.percentage).toBeCloseTo(66.67, 1);
  });

  it("excludes unverified from denominator and reports coverage", () => {
    const s = computeAttendancePercentage([
      { outcome: "PRESENT" },
      { outcome: "UNVERIFIED" },
      { outcome: "ABSENT" },
    ]);
    expect(s.denominator).toBe(2);
    expect(s.unverified).toBe(1);
    expect(s.coverage).toBeCloseTo(66.67, 1);
  });
});
