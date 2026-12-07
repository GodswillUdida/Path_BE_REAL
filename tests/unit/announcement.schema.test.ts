import { describe, it, expect } from "vitest";
import { createAnnouncementSchema } from "@/modules/announcement/announcement.schema";

describe("createAnnouncementSchema", () => {
  const base = {
    title: "Hello",
    body: "World body content",
    audience: "TARGETED" as const,
    cohortIds: ["11111111-1111-1111-1111-111111111111"],
  };

  it("accepts valid targeted create without email", () => {
    const r = createAnnouncementSchema.safeParse(base);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.sendEmail).toBe(false);
  });

  it("rejects sendEmail true", () => {
    const r = createAnnouncementSchema.safeParse({ ...base, sendEmail: true });
    expect(r.success).toBe(false);
  });

  it("rejects TARGETED without targets", () => {
    const r = createAnnouncementSchema.safeParse({
      title: "t",
      body: "b",
      audience: "TARGETED",
    });
    expect(r.success).toBe(false);
  });

  it("rejects publish + scheduledFor together", () => {
    const r = createAnnouncementSchema.safeParse({
      ...base,
      publish: true,
      scheduledFor: new Date(Date.now() + 3600_000),
    });
    expect(r.success).toBe(false);
  });

  it("rejects scheduledFor in the past", () => {
    const r = createAnnouncementSchema.safeParse({
      ...base,
      scheduledFor: new Date("2020-01-01"),
    });
    expect(r.success).toBe(false);
  });
});
