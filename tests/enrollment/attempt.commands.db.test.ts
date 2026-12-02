/**
 * DB integration tests for LearningAttempt official lifecycle.
 * Requires TEST_DATABASE_URL and migrated schema.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { testPrisma, truncateAll } from "../setup/db";
import {
  AttemptError,
  completeAttempt,
  ensureOfficialCohortAttempt,
  ensureAttemptsOnCohortActivation,
  markAttemptInProgress,
  resolveAttemptForProgress,
} from "../../src/modules/enrollment/enrollment.attempt.service";
import { upsertEnrollmentForCourse } from "../../src/modules/enrollment/enrollment.commands";

async function seedBase() {
  const admin = await testPrisma.user.create({
    data: {
      email: `admin-${crypto.randomUUID()}@test.local`,
      name: "Admin",
      emailVerified: true,
      role: "admin",
    },
  });
  const user = await testPrisma.user.create({
    data: {
      email: `learner-${crypto.randomUUID()}@test.local`,
      name: "Learner",
      emailVerified: true,
      role: "student",
    },
  });
  const course = await testPrisma.course.create({
    data: {
      title: "FR",
      slug: `fr-${crypto.randomUUID().slice(0, 8)}`,
      code: `FR-${crypto.randomUUID().slice(0, 6)}`,
      description: "d",
      status: "PUBLISHED",
    },
  });
  const cohort = await testPrisma.cohort.create({
    data: {
      name: "Batch",
      slug: `b-${crypto.randomUUID().slice(0, 8)}`,
      status: "ACTIVE",
      startsAt: new Date(),
      endsAt: new Date(Date.now() + 90 * 86_400_000),
      createdById: admin.id,
    },
  });
  await testPrisma.cohortCourse.create({
    data: { cohortId: cohort.id, courseId: course.id },
  });
  return { admin, user, course, cohort };
}

describe("LearningAttempt official lifecycle (DB)", () => {
  beforeEach(truncateAll);
  afterAll(() => testPrisma.$disconnect());

  it("ensureOfficialCohortAttempt is idempotent", async () => {
    const { user, course, cohort, admin } = await seedBase();
    const enrollment = await testPrisma.enrollment.create({
      data: {
        userId: user.id,
        courseId: course.id,
        source: "COHORT_SEAT",
        cohortId: cohort.id,
        status: "ACTIVE",
        startedAt: new Date(),
        expiresAt: new Date(Date.now() + 90 * 86_400_000),
      },
    });

    const a = await testPrisma.$transaction((tx) =>
      ensureOfficialCohortAttempt(tx, {
        enrollmentId: enrollment.id,
        cohortId: cohort.id,
      }),
    );
    expect(a.created).toBe(true);
    expect(a.status).toBe("NOT_STARTED");

    const b = await testPrisma.$transaction((tx) =>
      ensureOfficialCohortAttempt(tx, {
        enrollmentId: enrollment.id,
        cohortId: cohort.id,
      }),
    );
    expect(b.created).toBe(false);
    expect(b.id).toBe(a.id);
    expect(await testPrisma.learningAttempt.count({ where: { enrollmentId: enrollment.id } })).toBe(
      1,
    );
  });

  it("repurchase does not create an attempt", async () => {
    const { user, course } = await seedBase();
    const pricing = await testPrisma.coursePricing.create({
      data: {
        courseId: course.id,
        name: "30d",
        price: 1000,
        currency: "NGN",
        accessDurationDays: 30,
      },
    });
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

    const en = await testPrisma.$transaction((tx) =>
      upsertEnrollmentForCourse(tx, {
        userId: user.id,
        courseId: course.id,
        pricingId: pricing.id,
        orderItemId: item.id,
        orderId: order.id,
        accessDurationDays: 30,
      }),
    );
    expect(await testPrisma.learningAttempt.count({ where: { enrollmentId: en.id } })).toBe(0);

    const order2 = await testPrisma.order.create({
      data: {
        userId: user.id,
        email: user.email,
        status: "PAID",
        totalAmount: 1000,
        currency: "NGN",
      },
    });
    const item2 = await testPrisma.orderItem.create({
      data: {
        orderId: order2.id,
        pricingId: pricing.id,
        unitPrice: 1000,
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
    expect(await testPrisma.learningAttempt.count({ where: { enrollmentId: en.id } })).toBe(0);
  });

  it("cohort activation creates attempts for members with enrollments", async () => {
    const { user, course, cohort, admin } = await seedBase();
    await testPrisma.cohortMember.create({
      data: {
        cohortId: cohort.id,
        userId: user.id,
        status: "ACTIVE",
        source: "ADMIN",
      },
    });
    const enrollment = await testPrisma.enrollment.create({
      data: {
        userId: user.id,
        courseId: course.id,
        source: "COHORT_SEAT",
        cohortId: cohort.id,
        status: "ACTIVE",
        startedAt: new Date(),
        expiresAt: new Date(Date.now() + 90 * 86_400_000),
      },
    });

    const result = await testPrisma.$transaction((tx) =>
      ensureAttemptsOnCohortActivation(tx, cohort.id),
    );
    expect(result.attemptsCreated).toBeGreaterThanOrEqual(1);
    const attempts = await testPrisma.learningAttempt.findMany({
      where: { enrollmentId: enrollment.id, cohortId: cohort.id, isLegacy: false },
    });
    expect(attempts).toHaveLength(1);
    expect(attempts[0].status).toBe("NOT_STARTED");
  });

  it("progress resolution requires explicit attemptId when multiple exist", async () => {
    const { user, course, cohort } = await seedBase();
    const enrollment = await testPrisma.enrollment.create({
      data: {
        userId: user.id,
        courseId: course.id,
        source: "COHORT_SEAT",
        cohortId: cohort.id,
        status: "ACTIVE",
        startedAt: new Date(),
        expiresAt: new Date(Date.now() + 90 * 86_400_000),
      },
    });
    await testPrisma.$transaction(async (tx) => {
      await ensureOfficialCohortAttempt(tx, {
        enrollmentId: enrollment.id,
        cohortId: cohort.id,
      });
      await tx.learningAttempt.create({
        data: {
          enrollmentId: enrollment.id,
          isLegacy: true,
          status: "IN_PROGRESS",
          startedAt: new Date(),
        },
      });
    });

    await expect(
      testPrisma.$transaction((tx) => resolveAttemptForProgress(tx, enrollment.id)),
    ).rejects.toMatchObject({ code: "ATTEMPT_AMBIGUOUS" });
  });
});
