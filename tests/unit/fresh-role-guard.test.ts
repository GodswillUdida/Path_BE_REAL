import { beforeEach, describe, expect, it, vi } from "vitest";

const authRepoMock = vi.hoisted(() => ({
  findAuthState: vi.fn(),
}));

vi.mock("@/modules/auth/auth.repo", () => ({
  authRepository: authRepoMock,
}));

import { freshRoleGuard } from "@/middleware/freshRoleGuard";

function invokeGuard(
  guard: ReturnType<typeof freshRoleGuard>,
  user?: { id: string; userId: string; role: string },
) {
  const req = { user } as any;
  const res = {} as any;
  const next = vi.fn();
  return { req, next, run: () => guard(req, res, next) };
}

describe("freshRoleGuard", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects requests without an authenticated actor", async () => {
    const { next, run } = invokeGuard(freshRoleGuard("admin"));
    await run();

    expect(next).toHaveBeenCalledOnce();
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 401 });
    expect(authRepoMock.findAuthState).not.toHaveBeenCalled();
  });

  it("rejects an instructor whose token role is stale after database demotion", async () => {
    authRepoMock.findAuthState.mockResolvedValue({
      role: "instructor",
      deletedAt: null,
    });

    const { next, run } = invokeGuard(freshRoleGuard("admin", "superadmin"), {
      id: "user-1",
      userId: "user-1",
      role: "admin",
    });
    await run();

    expect(authRepoMock.findAuthState).toHaveBeenCalledWith("user-1");
    expect(next).toHaveBeenCalledOnce();
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });

  it("rejects deleted accounts even when their current role is allowed", async () => {
    authRepoMock.findAuthState.mockResolvedValue({
      role: "admin",
      deletedAt: new Date(),
    });

    const { next, run } = invokeGuard(freshRoleGuard("admin"), {
      id: "user-1",
      userId: "user-1",
      role: "admin",
    });
    await run();

    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 401 });
  });

  it("refreshes the downstream actor role from the database", async () => {
    authRepoMock.findAuthState.mockResolvedValue({
      role: "superadmin",
      deletedAt: null,
    });

    const { req, next, run } = invokeGuard(freshRoleGuard("admin", "superadmin"), {
      id: "user-1",
      userId: "user-1",
      role: "admin",
    });
    await run();

    expect(req.user.role).toBe("superadmin");
    expect(next).toHaveBeenCalledWith();
  });

  it("allows a current administrator and rejects no other role implicitly", async () => {
    authRepoMock.findAuthState.mockResolvedValue({
      role: "admin",
      deletedAt: null,
    });

    const { next, run } = invokeGuard(freshRoleGuard("admin", "superadmin"), {
      id: "admin-1",
      userId: "admin-1",
      role: "admin",
    });
    await run();

    expect(next).toHaveBeenCalledWith();
  });
});
