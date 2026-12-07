import { describe, it, expect } from "vitest";
import type { LiveSessionStatus } from "@prisma/client";

const TRANSITIONS: Record<LiveSessionStatus, LiveSessionStatus[]> = {
  SCHEDULED: ["LIVE", "CANCELLED", "ENDED"],
  LIVE: ["ENDED", "CANCELLED"],
  ENDED: [],
  CANCELLED: [],
};

function canTransition(from: LiveSessionStatus, to: LiveSessionStatus) {
  if (from === to) return true;
  return (TRANSITIONS[from] ?? []).includes(to);
}

describe("live session transitions", () => {
  it("allows SCHEDULED -> LIVE / CANCELLED / ENDED", () => {
    expect(canTransition("SCHEDULED", "LIVE")).toBe(true);
    expect(canTransition("SCHEDULED", "CANCELLED")).toBe(true);
    expect(canTransition("SCHEDULED", "ENDED")).toBe(true);
  });
  it("allows LIVE -> ENDED / CANCELLED", () => {
    expect(canTransition("LIVE", "ENDED")).toBe(true);
    expect(canTransition("LIVE", "CANCELLED")).toBe(true);
  });
  it("blocks terminal reverse transitions", () => {
    expect(canTransition("ENDED", "LIVE")).toBe(false);
    expect(canTransition("CANCELLED", "SCHEDULED")).toBe(false);
    expect(canTransition("LIVE", "SCHEDULED")).toBe(false);
  });
});
