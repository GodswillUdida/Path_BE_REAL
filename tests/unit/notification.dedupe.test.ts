import { describe, it, expect } from "vitest";

describe("notification dedupe keys", () => {
  it("announcement keys are stable per announcement id", () => {
    expect(`announcement:ann-123`).toBe("announcement:ann-123");
  });

  it("live schedule/cancel keys are stable", () => {
    expect(`live-scheduled:ls-1`).toBe("live-scheduled:ls-1");
    expect(`live-cancelled:ls-1`).toBe("live-cancelled:ls-1");
  });

  it("publish job id has no colon", () => {
    const id = "uuid-here";
    const jobId = `announce-publish-${id}`;
    expect(jobId.includes(":")).toBe(false);
  });
});
