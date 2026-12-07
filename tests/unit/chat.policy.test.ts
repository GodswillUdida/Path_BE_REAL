/**
 * Chat policy unit coverage (ownership, edit window, HTML strip contract).
 */

import { describe, it, expect } from "vitest";

const EDIT_WINDOW_MS = 15 * 60 * 1000;

function canEditOwnMessage(opts: {
  senderId: string;
  actorId: string;
  createdAt: Date;
  deletedAt: Date | null;
  now?: Date;
}) {
  if (opts.deletedAt) return false;
  if (opts.senderId !== opts.actorId) return false;
  const now = opts.now ?? new Date();
  return now.getTime() - opts.createdAt.getTime() <= EDIT_WINDOW_MS;
}

function scrubBody(raw: string): string {
  return raw.replace(/<[^>]*>/g, "").trim();
}

describe("chat message ownership and edit window", () => {
  it("owner can edit within window", () => {
    expect(
      canEditOwnMessage({
        senderId: "u1",
        actorId: "u1",
        createdAt: new Date(Date.now() - 60_000),
        deletedAt: null,
      }),
    ).toBe(true);
  });

  it("owner cannot edit after window", () => {
    expect(
      canEditOwnMessage({
        senderId: "u1",
        actorId: "u1",
        createdAt: new Date(Date.now() - EDIT_WINDOW_MS - 1),
        deletedAt: null,
      }),
    ).toBe(false);
  });

  it("non-owner cannot edit", () => {
    expect(
      canEditOwnMessage({
        senderId: "u1",
        actorId: "u2",
        createdAt: new Date(),
        deletedAt: null,
      }),
    ).toBe(false);
  });

  it("deleted message cannot be edited", () => {
    expect(
      canEditOwnMessage({
        senderId: "u1",
        actorId: "u1",
        createdAt: new Date(),
        deletedAt: new Date(),
      }),
    ).toBe(false);
  });

  it("strips HTML tags from body", () => {
    expect(scrubBody("<script>alert(1)</script>hello")).toBe("alert(1)hello");
    expect(scrubBody("   ")).toBe("");
  });
});
