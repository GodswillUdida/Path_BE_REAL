import { describe, it, expect } from "vitest";
import crypto from "crypto";

function hashToken(raw: string) {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

describe("QR token security primitives", () => {
  it("hashes are deterministic and not equal to raw", () => {
    const raw = crypto.randomBytes(32).toString("base64url");
    const h = hashToken(raw);
    expect(h).toHaveLength(64);
    expect(h).not.toBe(raw);
    expect(hashToken(raw)).toBe(h);
  });

  it("different tokens produce different hashes", () => {
    const a = hashToken("token-a-xxxxxxxxxxxxxxxx");
    const b = hashToken("token-b-xxxxxxxxxxxxxxxx");
    expect(a).not.toBe(b);
  });

  it("session window rejects outside bounds", () => {
    const startsAt = new Date("2026-06-01T10:00:00Z");
    const endsAt = new Date("2026-06-01T12:00:00Z");
    const windowStart = new Date(startsAt.getTime() - 15 * 60_000);
    const windowEnd = new Date(endsAt.getTime() + 30 * 60_000);
    const tooEarly = new Date("2026-06-01T09:00:00Z");
    const tooLate = new Date("2026-06-01T13:00:00Z");
    const ok = new Date("2026-06-01T10:30:00Z");
    expect(tooEarly < windowStart || tooEarly > windowEnd).toBe(true);
    expect(tooLate < windowStart || tooLate > windowEnd).toBe(true);
    expect(ok >= windowStart && ok <= windowEnd).toBe(true);
  });
});
