/**
 * order.repo.ts
 * Single point of contact with Prisma for the Order/OrderItem domain.
 * Functions that join a transaction take `tx` as their first argument.
 *
 * SCOPE: order CREATION and READ only. Fulfillment (enrollments, seats)
 * lives in payment.fulfillment.ts.
 */

import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { Tx } from "@/utils/withTransaction";

export const ZERO = new Prisma.Decimal(0);

export const isUniqueViolation = (e: unknown): boolean =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

// ─────────────────────────────────────────────────────────────────────────────
// SELECT SHAPES  (a line is a course offer OR a seat: one of pricing / cohortOffer is null)
// ─────────────────────────────────────────────────────────────────────────────

export const ORDER_DETAIL_SELECT = {
  id: true,
  userId: true,
  email: true,
  name: true,
  phone: true,
  totalAmount: true,
  isFreeOrder: true,
  currency: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  expiresAt: true,
  items: {
    select: {
      id: true,
      pricingId: true,
      cohortOfferId: true,
      unitPrice: true,
      quantity: true,
      bonusDays: true,
      createdAt: true,
      includesCourseAccess: true,
      includedCourseIds: true,
      cohortEndsAt: true,
      pricing: {
        select: {
          id: true,
          name: true,
          accessDurationDays: true,
          course: { select: { id: true, title: true, slug: true } },
        },
      },
      cohortOffer: {
        select: {
          id: true,
          name: true,
          cohort: { select: { id: true, name: true, startsAt: true, endsAt: true } },
        },
      },
    },
  },
  payments: {
    select: { id: true, reference: true, status: true, gateway: true, amount: true, createdAt: true },
  },
} satisfies Prisma.OrderSelect;

export type OrderDetail = Prisma.OrderGetPayload<{ select: typeof ORDER_DETAIL_SELECT }>;

export const ORDER_LIST_SELECT = {
  id: true,
  totalAmount: true,
  isFreeOrder: true,
  currency: true,
  status: true,
  createdAt: true,
  expiresAt: true,
  items: {
    select: {
      id: true,
      unitPrice: true,
      quantity: true,
      pricing: { select: { name: true, course: { select: { id: true, title: true, slug: true } } } },
      cohortOffer: { select: { name: true, cohort: { select: { id: true, name: true } } } },
    },
  },
} satisfies Prisma.OrderSelect;

export type OrderListItem = Prisma.OrderGetPayload<{ select: typeof ORDER_LIST_SELECT }>;

// ─────────────────────────────────────────────────────────────────────────────
// PRODUCT LOOKUPS
// ─────────────────────────────────────────────────────────────────────────────

export async function findPurchasablePricingsTx(tx: Tx, pricingIds: string[]) {
  if (pricingIds.length === 0) return [];
  return tx.coursePricing.findMany({
    where: { id: { in: [...new Set(pricingIds)] }, isActive: true },
    select: {
      id: true,
      price: true,
      currency: true,
      isFree: true,
      bonusDays: true,
      course: {
        select: {
          id: true,
          title: true,
          slug: true,
          status: true,
          deletedAt: true,
        },
      },
    },
  });
}

export async function findPurchasableOffersTx(tx: Tx, offerIds: string[]) {
  if (offerIds.length === 0) return [];
  return tx.cohortOffer.findMany({
    where: { id: { in: [...new Set(offerIds)] }, isActive: true },
    select: {
      id: true,
      name: true,
      price: true,
      currency: true,
      bonusDays: true,
      includesCourseAccess: true,
      opensAt: true,
      closesAt: true,
      cohort: {
        select: {
          id: true,
          name: true,
          status: true,
          deletedAt: true,
          capacity: true,
          endsAt: true,
          courses: {
            select: {
              courseId: true,
              course: {
                select: {
                  id: true,
                  title: true,
                  status: true,
                  deletedAt: true,
                },
              },
            },
          },
        },
      },
    },
  });
}

export async function findUserForCheckoutTx(tx: Tx, userId: string) {
  return tx.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      name: true,
      emailVerified: true,
      studentProfile: {
        select: { status: true },
      },
    },
  });
}

export async function findCheckoutProductsTx(
  tx: Tx,
  pricingIds: string[],
  offerIds: string[],
) {
  const [pricings, offers] = await Promise.all([
    findPurchasablePricingsTx(tx, pricingIds),
    findPurchasableOffersTx(tx, offerIds),
  ]);

  return { pricings, offers };
}

/** Courses where the learner already has ACTIVE LIFETIME access (nothing left to buy). */
export async function findLifetimeCourseIdsTx(
  tx: Tx,
  userId: string,
  courseIds: string[],
): Promise<string[]> {
  if (courseIds.length === 0) return [];

  const rows = await tx.enrollment.findMany({
    where: {
      userId,
      courseId: { in: [...new Set(courseIds)] },
      status: "ACTIVE",
      expiresAt: null,
    },
    select: { courseId: true },
  });

  return rows.map((row) => row.courseId);
}

export async function findRevokedCourseIdsTx(
  tx: Tx,
  userId: string,
  courseIds: string[],
): Promise<string[]> {
  if (courseIds.length === 0) return [];

  const rows = await tx.enrollment.findMany({
    where: {
      userId,
      courseId: { in: [...new Set(courseIds)] },
      status: "REVOKED",
    },
    select: { courseId: true },
  });

  return rows.map((row) => row.courseId);
}


export async function findPendingOrdersForReuseTx(
  tx: Tx,
  userId: string,
  now: Date,
) {
  return tx.order.findMany({
    where: {
      userId,
      status: "PENDING",
      expiresAt: { gt: now },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: ORDER_DETAIL_SELECT,
  });
}

/**
 * Retire an unpaid pending order only when it has no payment records.
 *
 * A payment record may still receive a late gateway success, even when
 * its current status is FAILED. Never retire payment-backed orders here.
 */
export async function failUnpaidPendingOrderTx(
  tx: Tx,
  orderId: string,
  userId: string,
  now: Date,
): Promise<boolean> {
  const result = await tx.order.updateMany({
    where: {
      id: orderId,
      userId,
      status: "PENDING",
      expiresAt: { gt: now },
      payments: { none: {} },
    },
    data: { status: "FAILED" },
  });

  return result.count === 1;
}


// ─────────────────────────────────────────────────────────────────────────────
// SEAT CAPACITY  (call inside the order transaction)
// ─────────────────────────────────────────────────────────────────────────────


/**
 * Cohorts where the user already occupies a seat (ACTIVE or SUSPENDED).
 * Suspended paid seats are still held — do not allow a second purchase.
 */
export async function findActiveMemberCohortIds(tx: Tx, userId: string, cohortIds: string[]): Promise<string[]> {
  if (cohortIds.length === 0) return [];
  const rows = await tx.cohortMember.findMany({
    where: { userId, cohortId: { in: [...new Set(cohortIds)] }, status: { in: ["ACTIVE", "SUSPENDED"] } },
    select: { cohortId: true },
  });
  return rows.map((r) => r.cohortId);
}

// ─────────────────────────────────────────────────────────────────────────────
// IDEMPOTENCY (database, not Redis: durable, replays the SAME order)
// ─────────────────────────────────────────────────────────────────────────────

export async function claimIdempotencyKey(tx: Tx, scope: string, key: string): Promise<void> {
  await tx.idempotencyKey.create({ data: { key, scope } }); // P2002 if already claimed
}

export async function storeIdempotentOrder(tx: Tx, scope: string, key: string, orderId: string): Promise<void> {
  await tx.idempotencyKey.update({
    where: { key_scope: { key, scope } },
    data: { response: { orderId }, statusCode: 201 },
  });
}

export async function findIdempotentOrderId(scope: string, key: string): Promise<string | null> {
  const row = await prisma.idempotencyKey.findUnique({
    where: { key_scope: { key, scope } },
    select: { response: true },
  });
  const response = row?.response as { orderId?: string } | null;
  return response?.orderId ?? null;
}

/** An identical unexpired PENDING order with at least 5 minutes left (avoids duplicate checkouts). */
// export async function findReusablePendingOrderId(userId: string, productKeys: Set<string>): Promise<string | null> {
//   if (productKeys.size === 0) return null;

//   const minExpiresAt = new Date(Date.now() + 5 * 60 * 1000);
//   const candidates = await prisma.order.findMany({
//     where: { userId, status: "PENDING", expiresAt: { gt: minExpiresAt } },
//     orderBy: [{ createdAt: "desc" }, { id: "desc" }],
//     take: 5,
//     select: {
//       id: true,
//       items: { select: { pricingId: true, cohortOfferId: true, quantity: true } },
//     },
//   });

//   for (const c of candidates) {
//     if (c.items.length !== productKeys.size) continue;
//     const keys = c.items.map((i) =>
//       i.pricingId ? `p:${i.pricingId}:${i.quantity}` : `c:${i.cohortOfferId}:${i.quantity}`,
//     );
//     const uniqueKeys = new Set(keys);
//     if (uniqueKeys.size === productKeys.size && keys.every((k) => productKeys.has(k))) {
//       return c.id;
//     }
//   }
//   return null;
// }

// ─────────────────────────────────────────────────────────────────────────────
// WRITE
// ─────────────────────────────────────────────────────────────────────────────

export interface InsertOrderInput {
  userId: string;
  email: string;
  name: string | null;
  phone: string | undefined;
  totalAmount: Prisma.Decimal; // real currency, exact
  currency: string;
  isFreeOrder: boolean;
  items: Array<{
    pricingId?: string;
    cohortOfferId?: string;
    unitPrice: Prisma.Decimal;
    quantity: number;
    bonusDays: number; // snapshot: fulfillment reads THIS, not the live offer
    includesCourseAccess?: boolean;
    includedCourseIds?: string[];
    cohortEndsAt?: Date | null;
  }>;
  expiresAt: Date;
  idempotencyKey?: string;
}

export async function insertOrder(tx: Tx, data: InsertOrderInput): Promise<OrderDetail> {
  return tx.order.create({
    data: {
      user: { connect: { id: data.userId } },
      email: data.email,
      name: data.name,
      phone: data.phone,
      totalAmount: data.totalAmount,
      currency: data.currency,
      isFreeOrder: data.isFreeOrder,
      status: "PENDING",
      expiresAt: data.expiresAt,
      idempotencyKey: data.idempotencyKey ?? null,
      items: {
        create: data.items.map((item) => ({
          pricingId: item.pricingId,
          cohortOfferId: item.cohortOfferId,
          unitPrice: item.unitPrice,
          quantity: item.quantity,
          bonusDays: item.bonusDays,
          includesCourseAccess: item.includesCourseAccess,
          includedCourseIds: item.includedCourseIds ?? [],
          cohortEndsAt: item.cohortEndsAt,
        })),
      },
    },
    select: ORDER_DETAIL_SELECT,
  });
}
// ─────────────────────────────────────────────────────────────────────────────
// READ
// ─────────────────────────────────────────────────────────────────────────────

export async function findOrdersForUser(
  userId: string,
  limit: number,
  offset: number,
): Promise<{ data: OrderListItem[]; total: number }> {
  const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 100);
  const safeOffset = Math.max(0, Math.trunc(offset));

  const [total, data] = await Promise.all([
    prisma.order.count({ where: { userId } }),
    prisma.order.findMany({
      where: { userId },
      select: ORDER_LIST_SELECT,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: safeOffset,
      take: safeLimit,
    }),
  ]);

  return { data, total };
}

export async function findOrderById(id: string): Promise<OrderDetail | null> {
  return prisma.order.findUnique({ where: { id }, select: ORDER_DETAIL_SELECT });
}

/**
 * Transitions stale PENDING orders to FAILED in bounded batches using SKIP LOCKED
 * so sweep jobs never block active checkouts or payment webhooks.
 */
/** PENDING -> FAILED for every order whose payment window has passed. */
export async function expireStaleOrders(): Promise<number> {
  const res = await prisma.order.updateMany({
    where: { status: "PENDING", expiresAt: { lt: new Date() } },
    data: { status: "FAILED" },
  });

  return res.count;
}
