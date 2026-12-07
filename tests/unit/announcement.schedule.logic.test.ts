/**
 * Pure logic for scheduled publish skip conditions (mirrors worker rules).
 */

import { describe, it, expect } from "vitest";

type Row = { status: string; scheduledFor: Date | null };

function shouldPublishNow(row: Row, now: Date): "publish" | "skip" | "reschedule" {
  if (row.status !== "SCHEDULED") return "skip";
  if (row.scheduledFor && row.scheduledFor.getTime() > now.getTime() + 5_000) {
    return "reschedule";
  }
  return "publish";
}

describe("scheduled publish decision", () => {
  const now = new Date("2026-06-01T12:00:00Z");

  it("skips non-SCHEDULED", () => {
    expect(shouldPublishNow({ status: "DRAFT", scheduledFor: null }, now)).toBe("skip");
    expect(shouldPublishNow({ status: "PUBLISHED", scheduledFor: null }, now)).toBe("skip");
    expect(shouldPublishNow({ status: "CANCELLED", scheduledFor: null }, now)).toBe("skip");
  });

  it("reschedules if scheduledFor still in the future", () => {
    expect(
      shouldPublishNow(
        { status: "SCHEDULED", scheduledFor: new Date("2026-06-01T13:00:00Z") },
        now,
      ),
    ).toBe("reschedule");
  });

  it("publishes when due", () => {
    expect(
      shouldPublishNow(
        { status: "SCHEDULED", scheduledFor: new Date("2026-06-01T11:00:00Z") },
        now,
      ),
    ).toBe("publish");
  });
});
