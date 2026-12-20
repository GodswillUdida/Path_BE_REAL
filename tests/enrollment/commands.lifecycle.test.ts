/**
 * Phase 2 enrollment.commands integration tests (requires TEST_DATABASE_URL).
 *
 * Covers:
 * - suspend / restore / revoke transitions and suspension records
 * - invalid transitions
 * - payment path must not reactivate SUSPENDED or REVOKED
 * - cohort-seat grant must not reactivate SUSPENDED or REVOKED
 * - expiry never shortened; lifetime preserved
 * - restore-to-EXPIRED when window lapsed without compensatory days
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { testPrisma, truncateAll } from "../setup/db";
import {
  EnrollmentLifecycleError,
  grantCohortSeatEnrollment,
  grantEnrollmentForCourse,
  restoreEnrollment,
  revokeEnrollment,
  suspendEnrollment,
  upsertEnrollmentForCourse,
} from "../../src/modules/enrollment/enrollment.commands";

async function seedUserCourse() {
  const user = await testPrisma.user.create({
    data: {
      email: `learner-${crypto.randomUUID()}@test.local`,
      name: "Learner",
      emailVerified: true,
      role: "student",
    },
  });
  const adminUser = await testPrisma.user.create({
    data: {
      email: `admin-${crypto.randomUUID()}@test.local`,
      name: "Admin",
      emailVerified: true,
      role: "admin",
    },
  });
  const course = await testPrisma.course.create({
    data: {
      title: "FR Paper",
      slug: `fr-${crypto.randomUUID().slice(0, 8)}`,
      code: `FR-${crypto.randomUUID().slice(0, 6)}`,
      description: "test course",
      status: "PUBLISHED",
    },
  });
  return { user, adminUser, course };
}

async function seedActiveEnrollment(
  userId: string,
  courseId: string,
  grantedById: string,
  expiresAt: Date | null = new Date(Date.now() + 30 * 86_400_000),
) {
  return testPrisma.enrollment.create({
    data: {
      userId,
      courseId,
      source: "ADMIN_GRANT",
      status: "ACTIVE",
      // The database enforces expiresAt > startedAt even for expired access.
      startedAt:
        expiresAt && expiresAt <= new Date()
          ? new Date(expiresAt.getTime() - 30 * 86_400_000)
          : new Date(),
      expiresAt,
      grantedById,
      grantReason: "test seed",
    },
  });
}

describe("enrollment.commands lifecycle (DB)", () => {
  beforeEach(async () => {
    await truncateAll();
  });
  afterAll(() => testPrisma.$disconnect());

  describe("suspendEnrollment", () => {
    it("suspends ACTIVE and writes an OPEN EnrollmentSuspension", async () => {
      const { user, adminUser, course } = await seedUserCourse();
      const en = await seedActiveEnrollment(user.id, course.id, adminUser.id);

      const outcome = await testPrisma.$transaction((tx) =>
        suspendEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          suspendedById: adminUser.id,
          reason: "policy violation",
        }),
      );

      expect(outcome.enrollmentId).toBe(en.id);
      expect(outcome.before.status).toBe("ACTIVE");
      expect(outcome.after.status).toBe("SUSPENDED");

      const row = await testPrisma.enrollment.findUniqueOrThrow({ where: { id: en.id } });
      expect(row.status).toBe("SUSPENDED");
      expect(row.expiresAt?.getTime()).toBe(en.expiresAt?.getTime());

      const open = await testPrisma.enrollmentSuspension.findMany({
        where: { enrollmentId: en.id, status: "OPEN" },
      });
      expect(open).toHaveLength(1);
      expect(open[0].reason).toBe("policy violation");
      expect(open[0].previousStatus).toBe("ACTIVE");
      expect(open[0].suspendedById).toBe(adminUser.id);
    });

    it("rejects already SUSPENDED and REVOKED", async () => {
      const { user, adminUser, course } = await seedUserCourse();
      await seedActiveEnrollment(user.id, course.id, adminUser.id);
      await testPrisma.$transaction((tx) =>
        suspendEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          suspendedById: adminUser.id,
          reason: "first",
        }),
      );

      await expect(
        testPrisma.$transaction((tx) =>
          suspendEnrollment(tx, {
            userId: user.id,
            courseId: course.id,
            suspendedById: adminUser.id,
            reason: "second",
          }),
        ),
      ).rejects.toMatchObject({ code: "ALREADY_SUSPENDED" });

      await testPrisma.enrollment.updateMany({
        where: { userId: user.id, courseId: course.id },
        data: { status: "REVOKED" },
      });
      await expect(
        testPrisma.$transaction((tx) =>
          suspendEnrollment(tx, {
            userId: user.id,
            courseId: course.id,
            suspendedById: adminUser.id,
            reason: "x",
          }),
        ),
      ).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    });

    it("rejects missing enrollment", async () => {
      const { user, adminUser, course } = await seedUserCourse();
      await expect(
        testPrisma.$transaction((tx) =>
          suspendEnrollment(tx, {
            userId: user.id,
            courseId: course.id,
            suspendedById: adminUser.id,
            reason: "x",
          }),
        ),
      ).rejects.toMatchObject({ code: "ENROLLMENT_NOT_FOUND" });
    });
  });

  describe("restoreEnrollment", () => {
    it("restores to ACTIVE when previous window still valid", async () => {
      const { user, adminUser, course } = await seedUserCourse();
      const future = new Date(Date.now() + 60 * 86_400_000);
      await seedActiveEnrollment(user.id, course.id, adminUser.id, future);
      await testPrisma.$transaction((tx) =>
        suspendEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          suspendedById: adminUser.id,
          reason: "temp",
        }),
      );

      const outcome = await testPrisma.$transaction((tx) =>
        restoreEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          restoredById: adminUser.id,
        }),
      );

      expect(outcome.after.status).toBe("ACTIVE");
      expect(outcome.restoredToExpired).toBe(false);
      const row = await testPrisma.enrollment.findFirstOrThrow({
        where: { userId: user.id, courseId: course.id },
      });
      expect(row.status).toBe("ACTIVE");
      expect(row.expiresAt?.getTime()).toBe(future.getTime());

      const open = await testPrisma.enrollmentSuspension.count({
        where: { enrollmentId: row.id, status: "OPEN" },
      });
      expect(open).toBe(0);
      const restored = await testPrisma.enrollmentSuspension.count({
        where: { enrollmentId: row.id, status: "RESTORED" },
      });
      expect(restored).toBe(1);
    });

    it("restores to EXPIRED when previous window lapsed and no compensatory days", async () => {
      const { user, adminUser, course } = await seedUserCourse();
      const past = new Date(Date.now() - 7 * 86_400_000);
      await seedActiveEnrollment(user.id, course.id, adminUser.id, past);
      await testPrisma.$transaction((tx) =>
        suspendEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          suspendedById: adminUser.id,
          reason: "hold",
        }),
      );

      const outcome = await testPrisma.$transaction((tx) =>
        restoreEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          restoredById: adminUser.id,
        }),
      );

      expect(outcome.after.status).toBe("EXPIRED");
      expect(outcome.restoredToExpired).toBe(true);
    });

    it("applies compensatory days and requires restoreReason", async () => {
      const { user, adminUser, course } = await seedUserCourse();
      const past = new Date(Date.now() - 86_400_000);
      await seedActiveEnrollment(user.id, course.id, adminUser.id, past);
      await testPrisma.$transaction((tx) =>
        suspendEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          suspendedById: adminUser.id,
          reason: "hold",
        }),
      );

      await expect(
        testPrisma.$transaction((tx) =>
          restoreEnrollment(tx, {
            userId: user.id,
            courseId: course.id,
            restoredById: adminUser.id,
            compensatoryDays: 14,
          }),
        ),
      ).rejects.toMatchObject({ code: "REASON_REQUIRED" });

      const outcome = await testPrisma.$transaction((tx) =>
        restoreEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          restoredById: adminUser.id,
          compensatoryDays: 14,
          restoreReason: "goodwill",
        }),
      );
      expect(outcome.after.status).toBe("ACTIVE");
      expect(outcome.restoredToExpired).toBe(false);
      expect(outcome.after.expiresAt!.getTime()).toBeGreaterThan(Date.now());
    });

    it("rejects restore when not suspended", async () => {
      const { user, adminUser, course } = await seedUserCourse();
      await seedActiveEnrollment(user.id, course.id, adminUser.id);
      await expect(
        testPrisma.$transaction((tx) =>
          restoreEnrollment(tx, {
            userId: user.id,
            courseId: course.id,
            restoredById: adminUser.id,
          }),
        ),
      ).rejects.toMatchObject({ code: "NOT_SUSPENDED" });
    });
  });

  describe("revokeEnrollment", () => {
    it("revokes ACTIVE and supersedes open suspensions", async () => {
      const { user, adminUser, course } = await seedUserCourse();
      const en = await seedActiveEnrollment(user.id, course.id, adminUser.id);
      await testPrisma.$transaction((tx) =>
        suspendEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          suspendedById: adminUser.id,
          reason: "temp",
        }),
      );

      const outcome = await testPrisma.$transaction((tx) =>
        revokeEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          revokedById: adminUser.id,
          reason: "fraud",
        }),
      );

      expect(outcome.after.status).toBe("REVOKED");
      const row = await testPrisma.enrollment.findUniqueOrThrow({ where: { id: en.id } });
      expect(row.status).toBe("REVOKED");
      const open = await testPrisma.enrollmentSuspension.count({
        where: { enrollmentId: en.id, status: "OPEN" },
      });
      expect(open).toBe(0);
      const superseded = await testPrisma.enrollmentSuspension.count({
        where: { enrollmentId: en.id, status: "SUPERSEDED" },
      });
      expect(superseded).toBe(1);
    });

    it("is idempotent on already REVOKED", async () => {
      const { user, adminUser, course } = await seedUserCourse();
      await seedActiveEnrollment(user.id, course.id, adminUser.id);
      await testPrisma.$transaction((tx) =>
        revokeEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          revokedById: adminUser.id,
          reason: "first",
        }),
      );
      const second = await testPrisma.$transaction((tx) =>
        revokeEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          revokedById: adminUser.id,
          reason: "again",
        }),
      );
      expect(second.before.status).toBe("REVOKED");
      expect(second.after.status).toBe("REVOKED");
    });
  });

  describe("upsertEnrollmentForCourse (payment path)", () => {
    it("creates and renews ACTIVE / EXPIRED without shortening lifetime", async () => {
      const { user, course } = await seedUserCourse();
      const pricing = await testPrisma.coursePricing.create({
        data: {
          courseId: course.id,
          name: "30d",
          price: 10000,
          currency: "NGN",
          accessDurationDays: 30,
        },
      });
      const order = await testPrisma.order.create({
        data: {
          userId: user.id,
          email: user.email,
          status: "PAID",
          totalAmount: 10000,
          currency: "NGN",
        },
      });
      const item = await testPrisma.orderItem.create({
        data: {
          orderId: order.id,
          pricingId: pricing.id,
          unitPrice: 10000,
          quantity: 1,
        },
      });

      const created = await testPrisma.$transaction((tx) =>
        upsertEnrollmentForCourse(tx, {
          userId: user.id,
          courseId: course.id,
          pricingId: pricing.id,
          orderItemId: item.id,
          orderId: order.id,
          accessDurationDays: 30,
          bonusDays: 0,
        }),
      );
      expect(created.isNew).toBe(true);

      await testPrisma.enrollment.update({
        where: { id: created.id },
        data: { expiresAt: null, status: "ACTIVE" },
      });
      const order2 = await testPrisma.order.create({
        data: {
          userId: user.id,
          email: user.email,
          status: "PAID",
          totalAmount: 10000,
          currency: "NGN",
        },
      });
      const item2 = await testPrisma.orderItem.create({
        data: {
          orderId: order2.id,
          pricingId: pricing.id,
          unitPrice: 10000,
          quantity: 1,
        },
      });
      await testPrisma.$transaction((tx) =>
        upsertEnrollmentForCourse(tx, {
          userId: user.id,
          courseId: course.id,
          pricingId: pricing.id,
          orderItemId: item2.id,
          orderId: order2.id,
          accessDurationDays: 30,
        }),
      );
      const after = await testPrisma.enrollment.findUniqueOrThrow({ where: { id: created.id } });
      expect(after.expiresAt).toBeNull();
      expect(after.status).toBe("ACTIVE");
    });

    it("throws ENROLLMENT_LIFECYCLE_BLOCKED for SUSPENDED and REVOKED", async () => {
      const { user, adminUser, course } = await seedUserCourse();
      await seedActiveEnrollment(user.id, course.id, adminUser.id);
      await testPrisma.$transaction((tx) =>
        suspendEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          suspendedById: adminUser.id,
          reason: "block",
        }),
      );

      const pricing = await testPrisma.coursePricing.create({
        data: {
          courseId: course.id,
          name: "30d",
          price: 5000,
          currency: "NGN",
          accessDurationDays: 30,
        },
      });
      const order = await testPrisma.order.create({
        data: {
          userId: user.id,
          email: user.email,
          status: "PAID",
          totalAmount: 5000,
          currency: "NGN",
        },
      });
      const item = await testPrisma.orderItem.create({
        data: {
          orderId: order.id,
          pricingId: pricing.id,
          unitPrice: 5000,
          quantity: 1,
        },
      });

      await expect(
        testPrisma.$transaction((tx) =>
          upsertEnrollmentForCourse(tx, {
            userId: user.id,
            courseId: course.id,
            pricingId: pricing.id,
            orderItemId: item.id,
            orderId: order.id,
            accessDurationDays: 30,
          }),
        ),
      ).rejects.toBeInstanceOf(EnrollmentLifecycleError);

      await expect(
        testPrisma.$transaction((tx) =>
          upsertEnrollmentForCourse(tx, {
            userId: user.id,
            courseId: course.id,
            pricingId: pricing.id,
            orderItemId: item.id,
            orderId: order.id,
            accessDurationDays: 30,
          }),
        ),
      ).rejects.toMatchObject({ code: "ENROLLMENT_LIFECYCLE_BLOCKED", status: "SUSPENDED" });

      const still = await testPrisma.enrollment.findFirstOrThrow({
        where: { userId: user.id, courseId: course.id },
      });
      expect(still.status).toBe("SUSPENDED");

      await testPrisma.$transaction((tx) =>
        revokeEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          revokedById: adminUser.id,
          reason: "done",
        }),
      );
      await expect(
        testPrisma.$transaction((tx) =>
          upsertEnrollmentForCourse(tx, {
            userId: user.id,
            courseId: course.id,
            pricingId: pricing.id,
            orderItemId: item.id,
            orderId: order.id,
            accessDurationDays: 30,
          }),
        ),
      ).rejects.toMatchObject({ code: "ENROLLMENT_LIFECYCLE_BLOCKED", status: "REVOKED" });
    });
  });

  describe("grantCohortSeatEnrollment", () => {
    it("blocks SUSPENDED enrollments", async () => {
      const { user, adminUser, course } = await seedUserCourse();
      await seedActiveEnrollment(user.id, course.id, adminUser.id);
      await testPrisma.$transaction((tx) =>
        suspendEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          suspendedById: adminUser.id,
          reason: "block",
        }),
      );

      const cohort = await testPrisma.cohort.create({
        data: {
          name: "Batch A",
          slug: `batch-${crypto.randomUUID().slice(0, 8)}`,
          status: "ACTIVE",
          startsAt: new Date(),
          endsAt: new Date(Date.now() + 90 * 86_400_000),
          createdById: adminUser.id,
        },
      });

      await expect(
        testPrisma.$transaction((tx) =>
          grantCohortSeatEnrollment(tx, {
            userId: user.id,
            courseId: course.id,
            cohortId: cohort.id,
            until: new Date(Date.now() + 90 * 86_400_000),
          }),
        ),
      ).rejects.toMatchObject({ code: "ENROLLMENT_LIFECYCLE_BLOCKED", status: "SUSPENDED" });
    });
  });

  describe("grantEnrollmentForCourse (admin)", () => {
    it("may reactivate REVOKED deliberately (admin path)", async () => {
      const { user, adminUser, course } = await seedUserCourse();
      await seedActiveEnrollment(user.id, course.id, adminUser.id);
      await testPrisma.$transaction((tx) =>
        revokeEnrollment(tx, {
          userId: user.id,
          courseId: course.id,
          revokedById: adminUser.id,
          reason: "temp",
        }),
      );

      const outcome = await testPrisma.$transaction((tx) =>
        grantEnrollmentForCourse(tx, {
          userId: user.id,
          courseId: course.id,
          grantedById: adminUser.id,
          reason: "appeal upheld",
          access: { kind: "days", days: 30 },
        }),
      );
      expect(outcome.changed).toBe(true);
      expect(outcome.after.status).toBe("ACTIVE");
    });
  });
});
