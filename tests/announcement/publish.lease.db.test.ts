/**
 * PostgreSQL integration tests -- announcement publish lease, recipients, authz.
 * Requires TEST_DATABASE_URL and applied migrations (including publish lease columns).
 * Do not run in CI until migration is applied locally.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { testPrisma, truncateAll } from "../setup/db";
import * as repo from "../../src/modules/announcement/announcement.repo";

async function seedUsers() {
  const admin = await testPrisma.user.create({
    data: {
      email: `admin-${crypto.randomUUID()}@test.local`,
      name: "Admin",
      emailVerified: true,
      role: "admin",
    },
  });
  const instructor = await testPrisma.user.create({
    data: {
      email: `inst-${crypto.randomUUID()}@test.local`,
      name: "Inst",
      emailVerified: true,
      role: "instructor",
    },
  });
  const studentA = await testPrisma.user.create({
    data: {
      email: `sa-${crypto.randomUUID()}@test.local`,
      name: "A",
      emailVerified: true,
      role: "student",
    },
  });
  const studentB = await testPrisma.user.create({
    data: {
      email: `sb-${crypto.randomUUID()}@test.local`,
      name: "B",
      emailVerified: true,
      role: "student",
    },
  });
  await testPrisma.studentProfile.create({
    data: { userId: studentA.id, status: "ACTIVE" },
  });
  await testPrisma.studentProfile.create({
    data: { userId: studentB.id, status: "ACTIVE" },
  });
  return { admin, instructor, studentA, studentB };
}

async function createPurchaseEnrollment(
  userId: string,
  courseId: string,
  status: "ACTIVE" | "SUSPENDED" = "ACTIVE",
) {
  // Reuse the single active 30-day offer required by the pricing partial index.
  const existingPricing = await testPrisma.coursePricing.findFirst({
    where: { courseId, accessDurationDays: 30, isActive: true },
    select: { id: true },
  });
  const pricing = existingPricing ?? await testPrisma.coursePricing.create({
    data: {
      courseId,
      name: "Test access",
      price: 1_000,
      currency: "NGN",
      accessDurationDays: 30,
    },
    select: { id: true },
  });
  const user = await testPrisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { email: true },
  });
  const order = await testPrisma.order.create({
    data: {
      userId,
      email: user.email,
      status: "PAID",
      totalAmount: 1_000,
      currency: "NGN",
    },
    select: { id: true },
  });
  const item = await testPrisma.orderItem.create({
    data: {
      orderId: order.id,
      pricingId: pricing.id,
      unitPrice: 1_000,
      quantity: 1,
    },
    select: { id: true },
  });
  return testPrisma.enrollment.create({
    data: {
      userId,
      courseId,
      source: "PURCHASE",
      pricingId: pricing.id,
      orderId: order.id,
      orderItemId: item.id,
      status,
      startedAt: new Date(Date.now() - 86_400_000),
      expiresAt: null,
    },
  });
}

describe("announcement publish lease (DB)", () => {
  beforeEach(truncateAll);
  afterAll(() => testPrisma.$disconnect());

  it("only one concurrent claimPublishLease succeeds", async () => {
    const { admin } = await seedUsers();
    const ann = await testPrisma.announcement.create({
      data: {
        title: "T",
        body: "B",
        audience: "ALL_STUDENTS",
        status: "SCHEDULED",
        scheduledFor: new Date(Date.now() - 1000),
        createdById: admin.id,
      },
    });

    const [a, b] = await Promise.all([
      repo.claimPublishLease(testPrisma, ann.id),
      repo.claimPublishLease(testPrisma, ann.id),
    ]);
    const tokens = [a, b].filter(Boolean);
    expect(tokens).toHaveLength(1);

    const row = await testPrisma.announcement.findUniqueOrThrow({
      where: { id: ann.id },
    });
    expect(row.status).toBe("PUBLISHING");
    expect(row.publishLeaseToken).toBe(tokens[0]!.token);
    expect(row.publishLeaseExpiresAt).toBeTruthy();
  });

  it("active lease cannot be reclaimed before expiry", async () => {
    const { admin } = await seedUsers();
    const ann = await testPrisma.announcement.create({
      data: {
        title: "T",
        body: "B",
        audience: "ALL_STUDENTS",
        status: "DRAFT",
        createdById: admin.id,
      },
    });
    const claimed = await repo.claimPublishLease(testPrisma, ann.id);
    expect(claimed).toBeTruthy();

    const steal = await repo.reclaimExpiredPublishLease(testPrisma, ann.id);
    expect(steal).toBeNull();

    const row = await testPrisma.announcement.findUniqueOrThrow({
      where: { id: ann.id },
    });
    expect(row.publishLeaseToken).toBe(claimed!.token);
  });

  it("expired lease can be reclaimed by exactly one worker", async () => {
    const { admin } = await seedUsers();
    const ann = await testPrisma.announcement.create({
      data: {
        title: "T",
        body: "B",
        audience: "ALL_STUDENTS",
        status: "PUBLISHING",
        publishLeaseToken: "old-token",
        publishLeaseExpiresAt: new Date(Date.now() - 60_000),
        createdById: admin.id,
      },
    });

    const [a, b] = await Promise.all([
      repo.reclaimExpiredPublishLease(testPrisma, ann.id),
      repo.reclaimExpiredPublishLease(testPrisma, ann.id),
    ]);
    const winners = [a, b].filter(Boolean);
    expect(winners).toHaveLength(1);

    const row = await testPrisma.announcement.findUniqueOrThrow({
      where: { id: ann.id },
    });
    expect(row.publishLeaseToken).toBe(winners[0]!.token);
    expect(row.publishLeaseExpiresAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it("finalizePublished requires matching lease token", async () => {
    const { admin } = await seedUsers();
    const ann = await testPrisma.announcement.create({
      data: {
        title: "T",
        body: "B",
        audience: "ALL_STUDENTS",
        status: "DRAFT",
        createdById: admin.id,
      },
    });
    const claimed = await repo.claimPublishLease(testPrisma, ann.id);
    expect(claimed).toBeTruthy();

    const bad = await repo.finalizePublished(
      testPrisma,
      ann.id,
      "wrong-token",
      0,
    );
    expect(bad).toBeNull();

    const ok = await repo.finalizePublished(
      testPrisma,
      ann.id,
      claimed!.token,
      3,
    );
    expect(ok?.status).toBe("PUBLISHED");
    expect(ok?.recipientCount).toBe(3);
    expect(ok?.publishLeaseToken).toBeNull();
  });

  it("extendPublishLease fails after ownership lost", async () => {
    const { admin } = await seedUsers();
    const ann = await testPrisma.announcement.create({
      data: {
        title: "T",
        body: "B",
        audience: "ALL_STUDENTS",
        status: "DRAFT",
        createdById: admin.id,
      },
    });
    const claimed = await repo.claimPublishLease(testPrisma, ann.id);
    await testPrisma.announcement.update({
      where: { id: ann.id },
      data: {
        publishLeaseToken: "other",
        publishLeaseExpiresAt: new Date(Date.now() + 120_000),
      },
    });
    const ok = await repo.extendPublishLease(
      testPrisma,
      ann.id,
      claimed!.token,
    );
    expect(ok).toBe(false);
  });
});

describe("course-targeted recipients (DB)", () => {
  beforeEach(truncateAll);
  afterAll(() => testPrisma.$disconnect());

  it("resolves active course enrollments and excludes suspended", async () => {
    const { admin, studentA, studentB } = await seedUsers();
    const course = await testPrisma.course.create({
      data: {
        title: "C",
        slug: `c-${crypto.randomUUID().slice(0, 8)}`,
        code: `C-${crypto.randomUUID().slice(0, 6)}`,
        description: "d",
        status: "PUBLISHED",
      },
    });
    await createPurchaseEnrollment(studentA.id, course.id, "ACTIVE");
    await createPurchaseEnrollment(studentB.id, course.id, "SUSPENDED");
    const ann = await testPrisma.announcement.create({
      data: {
        title: "Course blast",
        body: "body",
        audience: "TARGETED",
        status: "DRAFT",
        createdById: admin.id,
        targets: { create: [{ courseId: course.id }] },
      },
    });

    const ids = await repo.resolveRecipientUserIds(testPrisma, {
      id: ann.id,
      audience: "TARGETED",
    });
    expect(ids).toContain(studentA.id);
    expect(ids).not.toContain(studentB.id);
  });

  it("mixed cohort+course targets union and dedupe", async () => {
    const { admin, studentA, studentB } = await seedUsers();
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
        name: "Batch",
        slug: `b-${crypto.randomUUID().slice(0, 8)}`,
        status: "ACTIVE",
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 90 * 86400_000),
        createdById: admin.id,
      },
    });
    await testPrisma.cohortMember.create({
      data: {
        cohortId: cohort.id,
        userId: studentA.id,
        status: "ACTIVE",
        source: "ADMIN",
      },
    });
    await createPurchaseEnrollment(studentA.id, course.id, "ACTIVE");
    await createPurchaseEnrollment(studentB.id, course.id, "ACTIVE");

    const ann = await testPrisma.announcement.create({
      data: {
        title: "Mixed",
        body: "body",
        audience: "TARGETED",
        status: "DRAFT",
        createdById: admin.id,
        targets: {
          create: [{ cohortId: cohort.id }, { courseId: course.id }],
        },
      },
    });
    const ids = await repo.resolveRecipientUserIds(testPrisma, {
      id: ann.id,
      audience: "TARGETED",
    });
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(studentA.id);
    expect(ids).toContain(studentB.id);
  });
});

describe("instructor list isolation (DB)", () => {
  beforeEach(truncateAll);
  afterAll(() => testPrisma.$disconnect());

  it("listAdmin instructorScoped only returns assigned cohort targets", async () => {
    const { admin, instructor } = await seedUsers();
    const c1 = await testPrisma.cohort.create({
      data: {
        name: "C1",
        slug: `c1-${crypto.randomUUID().slice(0, 6)}`,
        status: "ACTIVE",
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 86400_000),
        createdById: admin.id,
      },
    });
    const c2 = await testPrisma.cohort.create({
      data: {
        name: "C2",
        slug: `c2-${crypto.randomUUID().slice(0, 6)}`,
        status: "ACTIVE",
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 86400_000),
        createdById: admin.id,
      },
    });
    await testPrisma.cohortInstructor.create({
      data: { cohortId: c1.id, userId: instructor.id },
    });

    const a1 = await testPrisma.announcement.create({
      data: {
        title: "Assigned",
        body: "b",
        audience: "TARGETED",
        status: "DRAFT",
        createdById: admin.id,
        targets: { create: [{ cohortId: c1.id }] },
      },
    });
    await testPrisma.announcement.create({
      data: {
        title: "Other",
        body: "b",
        audience: "TARGETED",
        status: "DRAFT",
        createdById: admin.id,
        targets: { create: [{ cohortId: c2.id }] },
      },
    });
    await testPrisma.announcement.create({
      data: {
        title: "All",
        body: "b",
        audience: "ALL_STUDENTS",
        status: "DRAFT",
        createdById: admin.id,
      },
    });

    const { rows, total } = await repo.listAdmin(testPrisma, {
      skip: 0,
      take: 50,
      restrictToCohortIds: [c1.id],
      instructorScoped: true,
    });
    expect(total).toBe(1);
    expect(rows.map((r) => r.id)).toEqual([a1.id]);
  });
});

describe("student feed visibility (DB)", () => {
  beforeEach(truncateAll);
  afterAll(() => testPrisma.$disconnect());

  it("course-targeted published announcement appears for eligible learner", async () => {
    const { admin, studentA, studentB } = await seedUsers();
    const course = await testPrisma.course.create({
      data: {
        title: "C",
        slug: `c-${crypto.randomUUID().slice(0, 8)}`,
        code: `C-${crypto.randomUUID().slice(0, 6)}`,
        description: "d",
        status: "PUBLISHED",
      },
    });
    await createPurchaseEnrollment(studentA.id, course.id, "ACTIVE");
    const ann = await testPrisma.announcement.create({
      data: {
        title: "For course",
        body: "b",
        audience: "TARGETED",
        status: "PUBLISHED",
        publishedAt: new Date(),
        createdById: admin.id,
        targets: { create: [{ courseId: course.id }] },
      },
    });

    const forA = await repo.listForStudent(testPrisma, {
      userId: studentA.id,
      cohortIds: [],
      courseIds: [course.id],
      hasActiveProfile: true,
      skip: 0,
      take: 20,
    });
    expect(forA.rows.map((r) => r.id)).toContain(ann.id);

    const forB = await repo.listForStudent(testPrisma, {
      userId: studentB.id,
      cohortIds: [],
      courseIds: [],
      hasActiveProfile: true,
      skip: 0,
      take: 20,
    });
    expect(forB.rows.map((r) => r.id)).not.toContain(ann.id);
  });
});
