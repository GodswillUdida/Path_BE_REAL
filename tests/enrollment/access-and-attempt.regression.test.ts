/**
 * Regression: access denial paths + seat attempt transaction consistency.
 * Requires TEST_DATABASE_URL for DB cases.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { testPrisma, truncateAll } from "../setup/db";
import { hasActiveAccess } from "../../src/modules/enrollment/enrollment.access";
import {
  ensureOfficialCohortAttempt,
  markAttemptInProgress,
  completeAttempt,
  resolveAttemptForProgress,
} from "../../src/modules/enrollment/enrollment.attempt.service";
import {
  grantCohortSeatEnrollment,
  upsertEnrollmentForCourse,
  EnrollmentLifecycleError,
} from "../../src/modules/enrollment/enrollment.commands";
import {
  canManageEnrollment,
  canSuspendCohortMember,
} from "../../src/modules/access/access.policy";

describe("hasActiveAccess regression", () => {
  const now = new Date("2026-06-15T12:00:00Z");

  it("denies ACTIVE but expired window", () => {
    expect(
      hasActiveAccess(
        {
          status: "ACTIVE",
          startedAt: new Date("2026-01-01"),
          expiresAt: new Date("2026-06-01"),
        },
        now,
      ),
    ).toBe(false);
  });

  it("denies future startedAt", () => {
    expect(
      hasActiveAccess(
        {
          status: "ACTIVE",
          startedAt: new Date("2026-07-01"),
          expiresAt: null,
        },
        now,
      ),
    ).toBe(false);
  });

  it("allows lifetime ACTIVE", () => {
    expect(
      hasActiveAccess(
        { status: "ACTIVE", startedAt: new Date("2026-01-01"), expiresAt: null },
        now,
      ),
    ).toBe(true);
  });

  it("denies SUSPENDED and REVOKED regardless of window", () => {
    expect(
      hasActiveAccess(
        {
          status: "SUSPENDED",
          startedAt: new Date("2026-01-01"),
          expiresAt: new Date("2026-12-01"),
        },
        now,
      ),
    ).toBe(false);
    expect(
      hasActiveAccess(
        { status: "REVOKED", startedAt: new Date("2026-01-01"), expiresAt: null },
        now,
      ),
    ).toBe(false);
  });
});

describe("instructor enrollment capabilities", () => {
  it("instructors cannot manage paid enrollment lifecycle", () => {
    const instructor = { id: "i1", role: "instructor" };
    expect(canManageEnrollment(instructor, "grant")).toBe(false);
    expect(canManageEnrollment(instructor, "suspend")).toBe(false);
    expect(canManageEnrollment(instructor, "revoke")).toBe(false);
    expect(canManageEnrollment(instructor, "renew")).toBe(false);
  });

  it("unassigned instructor cannot suspend cohort members", () => {
    expect(canSuspendCohortMember({ id: "i1", role: "instructor" }, false)).toBe(false);
  });
});

describe("seat fulfillment + attempt (DB)", () => {
  beforeEach(truncateAll);
  afterAll(() => testPrisma.$disconnect());

  async function seed() {
    const admin = await testPrisma.user.create({
      data: {
        email: `a-${crypto.randomUUID()}@t.local`,
        name: "A",
        emailVerified: true,
        role: "admin",
      },
    });
    const user = await testPrisma.user.create({
      data: {
        email: `u-${crypto.randomUUID()}@t.local`,
        name: "U",
        emailVerified: true,
        role: "student",
      },
    });
    const course = await testPrisma.course.create({
      data: {
        title: "C",
        slug: `c-${crypto.randomUUID().slice(0, 8)}`,
        code: `C-${crypto.randomUUID().slice(0, 6)}`,
        description: "d",
        status: "PUBLISHED",
      },
    });
    const cohort = await testPrisma.cohort.create({
      data: {
        name: "B",
        slug: `b-${crypto.randomUUID().slice(0, 8)}`,
        status: "ACTIVE",
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 60 * 86_400_000),
        createdById: admin.id,
      },
    });
    return { admin, user, course, cohort };
  }

  it("grantCohortSeatEnrollment creates enrollment + official attempt atomically and is idempotent", async () => {
    const { user, course, cohort } = await seed();
    const until = new Date(Date.now() + 60 * 86_400_000);

    const first = await testPrisma.$transaction((tx) =>
      grantCohortSeatEnrollment(tx, {
        userId: user.id,
        courseId: course.id,
        cohortId: cohort.id,
        until,
      }),
    );
    expect(first.isNew).toBe(true);

    const attempts = await testPrisma.learningAttempt.findMany({
      where: { enrollmentId: first.id, cohortId: cohort.id },
    });
    expect(attempts).toHaveLength(1);
    expect(attempts[0].status).toBe("NOT_STARTED");
    expect(attempts[0].isLegacy).toBe(false);

    const second = await testPrisma.$transaction((tx) =>
      grantCohortSeatEnrollment(tx, {
        userId: user.id,
        courseId: course.id,
        cohortId: cohort.id,
        until,
      }),
    );
    expect(second.isNew).toBe(false);
    expect(second.id).toBe(first.id);
    expect(
      await testPrisma.learningAttempt.count({
        where: { enrollmentId: first.id, cohortId: cohort.id },
      }),
    ).toBe(1);
  });

  it("duplicate seat grant after SUSPEND throws without granting access", async () => {
    const { user, course, cohort, admin } = await seed();
    const until = new Date(Date.now() + 60 * 86_400_000);

    await testPrisma.$transaction((tx) =>
      grantCohortSeatEnrollment(tx, {
        userId: user.id,
        courseId: course.id,
        cohortId: cohort.id,
        until,
      }),
    );

    await testPrisma.enrollment.update({
      where: { userId_courseId: { userId: user.id, courseId: course.id } },
      data: { status: "SUSPENDED" },
    });

    await expect(
      testPrisma.$transaction((tx) =>
        grantCohortSeatEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          cohortId: cohort.id,
          until,
        }),
      ),
    ).rejects.toBeInstanceOf(EnrollmentLifecycleError);

    const en = await testPrisma.enrollment.findUniqueOrThrow({
      where: { userId_courseId: { userId: user.id, courseId: course.id } },
    });
    expect(en.status).toBe("SUSPENDED");
  });

  it("course repurchase does not add LearningAttempts", async () => {
    const { user, course } = await seed();
    const pricing = await testPrisma.coursePricing.create({
      data: {
        courseId: course.id,
        name: "30d",
        price: 1000,
        currency: "NGN",
        accessDurationDays: 30,
      },
    });

    async function buy() {
      const order = await testPrisma.order.create({
        data: {
          userId: user.id,
          email: user.email,
          status: "PAID",
          totalAmount: 1000,
          currency: "NGN",
        },
      });
      const item = await testPrisma.orderItem.create({
        data: {
          orderId: order.id,
          pricingId: pricing.id,
          unitPrice: 1000,
          quantity: 1,
        },
      });
      return testPrisma.$transaction((tx) =>
        upsertEnrollmentForCourse(tx, {
          userId: user.id,
          courseId: course.id,
          pricingId: pricing.id,
          orderItemId: item.id,
          orderId: order.id,
          accessDurationDays: 30,
        }),
      );
    }

    const first = await buy();
    await buy();
    expect(await testPrisma.learningAttempt.count({ where: { enrollmentId: first.id } })).toBe(0);
  });

  it("completed attempt rejects further progress resolution", async () => {
    const { user, course, cohort } = await seed();
    const en = await testPrisma.enrollment.create({
      data: {
        userId: user.id,
        courseId: course.id,
        source: "COHORT_SEAT",
        cohortId: cohort.id,
        status: "ACTIVE",
        startedAt: new Date(),
        expiresAt: new Date(Date.now() + 30 * 86_400_000),
      },
    });
    const { id } = await testPrisma.$transaction((tx) =>
      ensureOfficialCohortAttempt(tx, { enrollmentId: en.id, cohortId: cohort.id }),
    );
    await testPrisma.$transaction((tx) => markAttemptInProgress(tx, id));
    await testPrisma.$transaction((tx) => completeAttempt(tx, id));

    await expect(
      testPrisma.$transaction((tx) => resolveAttemptForProgress(tx, en.id, id)),
    ).rejects.toMatchObject({ code: "ATTEMPT_IMMUTABLE" });
  });
});

describe("multi-cohort attempts and concurrent ensure", () => {
  beforeEach(truncateAll);
  afterAll(() => testPrisma.$disconnect());

  it("same Enrollment can have separate attempts per cohort", async () => {
    const admin = await testPrisma.user.create({
      data: {
        email: `a-${crypto.randomUUID()}@t.local`,
        name: "A",
        emailVerified: true,
        role: "admin",
      },
    });
    const user = await testPrisma.user.create({
      data: {
        email: `u-${crypto.randomUUID()}@t.local`,
        name: "U",
        emailVerified: true,
        role: "student",
      },
    });
    const course = await testPrisma.course.create({
      data: {
        title: "C",
        slug: `c-${crypto.randomUUID().slice(0, 8)}`,
        code: `C-${crypto.randomUUID().slice(0, 6)}`,
        description: "d",
        status: "PUBLISHED",
      },
    });
    const mkCohort = () =>
      testPrisma.cohort.create({
        data: {
          name: "B",
          slug: `b-${crypto.randomUUID().slice(0, 8)}`,
          status: "ACTIVE",
          startsAt: new Date(),
          endsAt: new Date(Date.now() + 60 * 86_400_000),
          createdById: admin.id,
        },
      });
    const c1 = await mkCohort();
    const c2 = await mkCohort();
    const en = await testPrisma.enrollment.create({
      data: {
        userId: user.id,
        courseId: course.id,
        source: "ADMIN_GRANT",
        grantedById: admin.id,
        grantReason: "multi-cohort attempt test",
        status: "ACTIVE",
        startedAt: new Date(),
        expiresAt: null,
      },
    });

    const a1 = await testPrisma.$transaction((tx) =>
      ensureOfficialCohortAttempt(tx, { enrollmentId: en.id, cohortId: c1.id }),
    );
    const a2 = await testPrisma.$transaction((tx) =>
      ensureOfficialCohortAttempt(tx, { enrollmentId: en.id, cohortId: c2.id }),
    );
    expect(a1.id).not.toBe(a2.id);
    expect(
      await testPrisma.learningAttempt.count({ where: { enrollmentId: en.id, isLegacy: false } }),
    ).toBe(2);
  });

  it("concurrent ensureOfficialCohortAttempt is idempotent under unique index", async () => {
    const admin = await testPrisma.user.create({
      data: {
        email: `a-${crypto.randomUUID()}@t.local`,
        name: "A",
        emailVerified: true,
        role: "admin",
      },
    });
    const user = await testPrisma.user.create({
      data: {
        email: `u-${crypto.randomUUID()}@t.local`,
        name: "U",
        emailVerified: true,
        role: "student",
      },
    });
    const course = await testPrisma.course.create({
      data: {
        title: "C",
        slug: `c-${crypto.randomUUID().slice(0, 8)}`,
        code: `C-${crypto.randomUUID().slice(0, 6)}`,
        description: "d",
        status: "PUBLISHED",
      },
    });
    const cohort = await testPrisma.cohort.create({
      data: {
        name: "B",
        slug: `b-${crypto.randomUUID().slice(0, 8)}`,
        status: "ACTIVE",
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 60 * 86_400_000),
        createdById: admin.id,
      },
    });
    const en = await testPrisma.enrollment.create({
      data: {
        userId: user.id,
        courseId: course.id,
        source: "COHORT_SEAT",
        cohortId: cohort.id,
        status: "ACTIVE",
        startedAt: new Date(),
        expiresAt: cohort.endsAt,
      },
    });

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        testPrisma.$transaction((tx) =>
          ensureOfficialCohortAttempt(tx, {
            enrollmentId: en.id,
            cohortId: cohort.id,
          }),
        ),
      ),
    );
    const ids = new Set(results.map((r) => r.id));
    expect(ids.size).toBe(1);
    expect(
      await testPrisma.learningAttempt.count({
        where: { enrollmentId: en.id, cohortId: cohort.id, isLegacy: false },
      }),
    ).toBe(1);
  });

  it("rejects progress write targeting another enrollment's attemptId", async () => {
    const admin = await testPrisma.user.create({
      data: {
        email: `a-${crypto.randomUUID()}@t.local`,
        name: "A",
        emailVerified: true,
        role: "admin",
      },
    });
    const u1 = await testPrisma.user.create({
      data: {
        email: `u1-${crypto.randomUUID()}@t.local`,
        name: "U1",
        emailVerified: true,
        role: "student",
      },
    });
    const u2 = await testPrisma.user.create({
      data: {
        email: `u2-${crypto.randomUUID()}@t.local`,
        name: "U2",
        emailVerified: true,
        role: "student",
      },
    });
    const course = await testPrisma.course.create({
      data: {
        title: "C",
        slug: `c-${crypto.randomUUID().slice(0, 8)}`,
        code: `C-${crypto.randomUUID().slice(0, 6)}`,
        description: "d",
        status: "PUBLISHED",
      },
    });
    const e1 = await testPrisma.enrollment.create({
      data: {
        userId: u1.id,
        courseId: course.id,
        source: "ADMIN_GRANT",
        status: "ACTIVE",
        startedAt: new Date(),
        expiresAt: null,
        grantedById: admin.id,
        grantReason: "t",
      },
    });
    const e2 = await testPrisma.enrollment.create({
      data: {
        userId: u2.id,
        courseId: course.id,
        source: "ADMIN_GRANT",
        status: "ACTIVE",
        startedAt: new Date(),
        expiresAt: null,
        grantedById: admin.id,
        grantReason: "t",
      },
    });
    const attempt = await testPrisma.learningAttempt.create({
      data: {
        enrollmentId: e1.id,
        status: "IN_PROGRESS",
        isLegacy: false,
        startedAt: new Date(),
      },
    });

    await expect(
      testPrisma.$transaction((tx) =>
        resolveAttemptForProgress(tx, e2.id, attempt.id),
      ),
    ).rejects.toMatchObject({ code: "ATTEMPT_NOT_FOUND" });
  });
});
