/**
 * @file order.service.ts
 * Checkout intent: course offers and live-class seats. No Prisma imports.
 *
 * Changes vs the previous version:
 *  - "already enrolled" no longer blocks renewals (it counted EXPIRED and
 *    REVOKED rows too, so nobody could ever renew). Now only ACTIVE LIFETIME
 *    access blocks a course; revoked learners are blocked by the purchase
 *    gate; everything else is a renewal and is allowed.
 *  - Seats: offer window, batch status, student status, no duplicate seat,
 *    capacity under a per-cohort lock (pending orders count as holds).
 *  - bonusDays is snapshotted onto each line.
 *  - Money is exact Decimal arithmetic, not JS floats.
 *  - Idempotency is durable (database) and REPLAYS the same order; the old
 *    Redis lock rejected the retry with an error, expired after 10 seconds,
 *    and the key was never even saved on the order.
 *  - An identical unexpired pending order is reused instead of duplicated.
 */

import { badRequest, conflict, forbidden, notFound } from "@/utils/errors";
import { withMetrics } from "../../utils/observability";
import logger from "@/utils/logger";
import { withTransaction } from "@/utils/withTransaction";
import * as repo from "./order.repo";
import type { CreateOrderDTO } from "./order.schema";
import type { OrderDetail, OrderListItem } from "./order.repo";
import { scheduleOrderExpiration } from "./order.queue";
import * as cohortRepo from "../cohort/cohort.repo";



const ORDER_EXPIRY_MS = 30 * 60 * 1000;
const MIN_REUSABLE_ORDER_REMAINING_MS = 5 * 60 * 1000;

/** Attach a stable machine-readable error code for frontend handling. */
const withCode = <E extends Error>(error: E, code: string): E =>
  Object.assign(error, { code });

type OrderSnapshotItem = {
  pricingId?: string | null;
  cohortOfferId?: string | null;
  quantity: number;
  unitPrice: { toString(): string };
  bonusDays?: number | null;
  includesCourseAccess?: boolean | null;
  includedCourseIds?: string[] | null;
  cohortEndsAt?: Date | null;
};

function buildOrderItems(
  dtoItems: CreateOrderDTO["items"],
  pricings: Awaited<ReturnType<typeof repo.findPurchasablePricingsTx>>,
  offers: Awaited<ReturnType<typeof repo.findPurchasableOffersTx>>,
) {
  const pricingMap = new Map(
    pricings.map((pricing) => [pricing.id, pricing]),
  );

  const offerMap = new Map(
    offers.map((offer) => [offer.id, offer]),
  );

  return dtoItems.map((item) => {
    if (item.pricingId) {
      const pricing = pricingMap.get(item.pricingId);

      if (!pricing) {
        throw badRequest(
          "Selected course pricing is no longer available",
        );
      }

      return {
        pricingId: pricing.id,
        unitPrice: pricing.price,
        quantity: item.quantity,
        bonusDays: pricing.bonusDays,
      };
    }

    const offer = item.cohortOfferId
      ? offerMap.get(item.cohortOfferId)
      : undefined;

    if (!offer) {
      throw badRequest(
        "Selected cohort offer is no longer available",
      );
    }

    // A cohort seat belongs to one authenticated student.
    if (item.quantity !== 1) {
      throw badRequest(
        "A cohort seat purchase must have a quantity of one",
      );
    }

    return {
      cohortOfferId: offer.id,
      unitPrice: offer.price,
      quantity: item.quantity,
      bonusDays: offer.bonusDays,
      includesCourseAccess: offer.includesCourseAccess,
      includedCourseIds: offer.includesCourseAccess
        ? offer.cohort.courses
          .map((course) => course.courseId)
          .sort()
        : [],
      cohortEndsAt: offer.cohort.endsAt,
    };
  });
}

/** Build a deterministic representation of an order item's commercial terms. */
function getOrderItemSnapshotKey(item: OrderSnapshotItem): string {
  return JSON.stringify({
    pricingId: item.pricingId ?? null,
    cohortOfferId: item.cohortOfferId ?? null,
    quantity: item.quantity,
    unitPrice: item.unitPrice.toString(),
    bonusDays: item.bonusDays ?? null,
    includesCourseAccess: item.includesCourseAccess ?? null,
    includedCourseIds: [...(item.includedCourseIds ?? [])].sort(),
    cohortEndsAt: item.cohortEndsAt?.toISOString() ?? null,
  });
}

/** Reuse only when every commercial term matches. */
function orderMatchesSnapshot(
  order: OrderDetail,
  items: readonly OrderSnapshotItem[],
  totalAmount: { toString(): string },
  currency: string,
  isFreeOrder: boolean,
): boolean {
  if (
    order.currency !== currency ||
    order.totalAmount.toString() !== totalAmount.toString() ||
    order.isFreeOrder !== isFreeOrder
  ) {
    return false;
  }

  const existingKeys = order.items
    .map(getOrderItemSnapshotKey)
    .sort();

  const requestedKeys = items
    .map(getOrderItemSnapshotKey)
    .sort();

  return (
    existingKeys.length === requestedKeys.length &&
    existingKeys.every(
      (key, index) => key === requestedKeys[index],
    )
  );
}

export async function createOrder(
  dto: CreateOrderDTO,
  userId: string,
  idempotencyKey?: string,
): Promise<OrderDetail> {
  return withMetrics("order.create", async () => {
    const scope = `order.create:${userId}`;

    // 1. Replay an existing idempotent request.
    if (idempotencyKey) {
      const replayId = await repo.findIdempotentOrderId(
        scope,
        idempotencyKey,
      );

      if (replayId) {
        const replay = await repo.findOrderById(replayId);

        if (replay?.userId === userId) {
          return replay;
        }
      }
    }

    // 2. Extract requested product IDs.
    const pricingIds = dto.items.flatMap((item) =>
      item.pricingId ? [item.pricingId] : [],
    );

    const offerIds = dto.items.flatMap((item) =>
      item.cohortOfferId ? [item.cohortOfferId] : [],
    );

    // 3. Initial lookup discovers the cohort locks required.
    const [initialPricings, initialOffers] = await withTransaction(
      (tx) =>
        Promise.all([
          repo.findPurchasablePricingsTx(tx, pricingIds),
          repo.findPurchasableOffersTx(tx, offerIds),
        ]),
    );

    if (
      initialPricings.length !== pricingIds.length ||
      initialOffers.length !== offerIds.length
    ) {
      throw notFound(
        "One or more selected items are invalid or no longer available",
      );
    }

    const initialCohortIds = [
      ...new Set(initialOffers.map((offer) => offer.cohort.id)),
    ].sort();

    let order: OrderDetail;

    try {
      order = await withTransaction(
        async (tx) => {
          // 4. Claim the idempotency key.
          // A concurrent request using the same key will fail with P2002.
          if (idempotencyKey) {
            await repo.claimIdempotencyKey(
              tx,
              scope,
              idempotencyKey,
            );
          }

          // 5. Acquire cohort locks before validating offers,
          // capacity, pending seat holds, or commercial changes.
          if (initialCohortIds.length > 0) {
            await cohortRepo.lockCohorts(
              tx,
              initialCohortIds,
            );
          }

          // 6. Re-fetch authoritative products.
          const fresh = await repo.findCheckoutProductsTx(
            tx,
            pricingIds,
            offerIds,
          );

          if (
            fresh.pricings.length !== pricingIds.length ||
            fresh.offers.length !== offerIds.length
          ) {
            throw badRequest(
              "One or more selected items are no longer available",
            );
          }

          // 7. Re-fetch the authenticated account inside this transaction.
          const user = await repo.findUserForCheckoutTx(
            tx,
            userId,
          );

          if (!user?.email) {
            throw notFound(
              "User account not found or incomplete",
            );
          }

          // 8. Cohort purchases require verified email and
          // an ACTIVE StudentProfile. Course purchases do not.
          if (fresh.offers.length > 0) {
            if (!user.emailVerified) {
              throw withCode(
                forbidden(
                  "Verify your email before buying a live-class seat",
                ),
                "EMAIL_VERIFICATION_REQUIRED",
              );
            }

            if (!user.studentProfile) {
              throw withCode(
                badRequest(
                  "Complete the student application before buying a live-class seat",
                ),
                "APPLICATION_REQUIRED",
              );
            }

            if (user.studentProfile.status !== "ACTIVE") {
              throw forbidden(
                "Your student account cannot buy live-class seats right now",
              );
            }
          }

          // 9. Verify that the cohort associations have not changed
          // since the initial lookup and lock discovery.
          const freshCohortIds = [
            ...new Set(fresh.offers.map((offer) => offer.cohort.id)),
          ].sort();

          if (
            freshCohortIds.length !== initialCohortIds.length ||
            freshCohortIds.some(
              (id, index) => id !== initialCohortIds[index],
            )
          ) {
            throw conflict(
              "Cohort information changed during checkout. Please try again.",
            );
          }

          const now = new Date();

          // 10. Validate course availability.
          for (const pricing of fresh.pricings) {
            if (
              pricing.course.deletedAt ||
              pricing.course.status !== "PUBLISHED"
            ) {
              throw badRequest(
                `"${pricing.course.title}" is not currently available for purchase`,
              );
            }
          }

          // 11. Validate cohort and offer availability.
          for (const offer of fresh.offers) {
            if (
              offer.cohort.deletedAt ||
              !["UPCOMING", "ACTIVE"].includes(
                offer.cohort.status,
              )
            ) {
              throw badRequest(
                `"${offer.cohort.name}" is not open for enrollment`,
              );
            }

            if (
              (offer.opensAt && offer.opensAt > now) ||
              (offer.closesAt && offer.closesAt < now)
            ) {
              throw badRequest(
                `Enrollment for "${offer.cohort.name}" is not open right now`,
              );
            }

            for (const association of offer.cohort.courses) {
              if (
                association.course.deletedAt ||
                association.course.status !== "PUBLISHED"
              ) {
                throw badRequest(
                  `A course associated with "${offer.cohort.name}" is no longer available`,
                );
              }
            }
          }

          // 12. Prevent repurchase of courses with lifetime access.
          const lifetimeCourseIds =
            await repo.findLifetimeCourseIdsTx(
              tx,
              userId,
              fresh.pricings.map(
                (pricing) => pricing.course.id,
              ),
            );

          if (lifetimeCourseIds.length > 0) {
            throw badRequest(
              "You already have lifetime access to one or more of the selected courses.",
            );
          }

          // 13. Prevent repurchase of revoked course entitlements.
          const courseIds = [
            ...fresh.pricings.map(
              (pricing) => pricing.course.id,
            ),
            ...fresh.offers.flatMap((offer) =>
              offer.includesCourseAccess
                ? offer.cohort.courses.map(
                  (course) => course.courseId,
                )
                : [],
            ),
          ];

          const revokedCourseIds =
            await repo.findRevokedCourseIdsTx(
              tx,
              userId,
              courseIds,
            );

          if (revokedCourseIds.length > 0) {
            throw forbidden(
              "One or more courses in this order are not available for purchase on your account",
            );
          }

          // 14. All items in an order must use the same currency.
          const currencies = new Set([
            ...fresh.pricings.map(
              (pricing) => pricing.currency,
            ),
            ...fresh.offers.map(
              (offer) => offer.currency,
            ),
          ]);

          if (currencies.size !== 1) {
            throw badRequest(
              "All items in an order must use the same currency",
            );
          }

          const currency = [...currencies][0];

          // 15. Build fresh commercial snapshots.
          const items = buildOrderItems(
            dto.items,
            fresh.pricings,
            fresh.offers,
          );

          const totalAmount = items.reduce(
            (sum, item) =>
              sum.add(
                item.unitPrice.mul(item.quantity),
              ),
            repo.ZERO,
          );

          const isFreeOrder = totalAmount.lte(0);

          // 16. Find pending orders belonging to this user.
          // This query runs inside the same transaction as creation.
          const candidates =
            await repo.findPendingOrdersForReuseTx(
              tx,
              userId,
              now,
            );

          const minimumReuseExpiry = new Date(
            now.getTime() +
            MIN_REUSABLE_ORDER_REMAINING_MS,
          );

          for (const candidate of candidates) {
            const hasPaymentRecords =
              candidate.payments.length > 0;

            const matches = orderMatchesSnapshot(
              candidate,
              items,
              totalAmount,
              currency,
              isFreeOrder,
            );

            const hasEnoughTime =
              candidate.expiresAt !== null &&
              candidate.expiresAt > minimumReuseExpiry;

            // Reuse only a fully matching order with sufficient
            // time remaining to complete payment.
            if (matches && hasEnoughTime) {
              if (idempotencyKey) {
                await repo.storeIdempotentOrder(
                  tx,
                  scope,
                  idempotencyKey,
                  candidate.id,
                );
              }

              return candidate;
            }

            // Only retire unpaid orders without payment records.
            // Payment-backed orders must remain untouched because
            // FAILED payments can still receive late success.
            if (!hasPaymentRecords) {
              await repo.failUnpaidPendingOrderTx(
                tx,
                candidate.id,
                userId,
                now,
              );
            }
          }

          // 17. Prevent duplicate cohort membership.
          if (fresh.offers.length > 0) {
            const already =
              await repo.findActiveMemberCohortIds(
                tx,
                userId,
                freshCohortIds,
              );

            if (already.length > 0) {
              throw badRequest(
                "You already have a seat in one of the selected batches",
              );
            }
          }

          // 18. Validate cohort capacity for a new order.
          // Aggregate requested seats by cohort because multiple offers
          // may belong to the same cohort.
          const requestedSeatsByCohort = new Map<
            string,
            { name: string; capacity: number; quantity: number }
          >();

          for (const item of items) {
            if (!item.cohortOfferId) continue;

            const offer = fresh.offers.find(
              (candidate) => candidate.id === item.cohortOfferId,
            );

            if (!offer) {
              throw badRequest(
                "Selected cohort offer is no longer available",
              );
            }

            const existing = requestedSeatsByCohort.get(
              offer.cohort.id,
            );

            if (existing) {
              existing.quantity += item.quantity;
            } else if (offer.cohort.capacity !== null) {
              requestedSeatsByCohort.set(offer.cohort.id, {
                name: offer.cohort.name,
                capacity: offer.cohort.capacity,
                quantity: item.quantity,
              });
            }
          }

          for (const [cohortId, requested] of requestedSeatsByCohort) {
            const used = await cohortRepo.countSeatsInUse(
              tx,
              cohortId,
            );

            if (used + requested.quantity > requested.capacity) {
              throw badRequest(
                `"${requested.name}" does not have enough available seats`,
              );
            }
          }

          // 19. Create the new order.
          const created = await repo.insertOrder(tx, {
            userId,
            email: user.email,
            name: user.name,
            phone: dto.phone,
            totalAmount,
            currency,
            isFreeOrder,
            items,
            expiresAt: new Date(
              now.getTime() + ORDER_EXPIRY_MS,
            ),
            idempotencyKey,
          });

          // 20. Persist the idempotency response.
          if (idempotencyKey) {
            await repo.storeIdempotentOrder(
              tx,
              scope,
              idempotencyKey,
              created.id,
            );
          }

          return created;
        },
        {
          maxWait: 5_000,
          timeout: 10_000,
        },
      );
    } catch (err) {
      // A concurrent request may have claimed this idempotency key.
      if (
        idempotencyKey &&
        repo.isUniqueViolation(err)
      ) {
        const winnerId =
          await repo.findIdempotentOrderId(
            scope,
            idempotencyKey,
          );

        const winner = winnerId
          ? await repo.findOrderById(winnerId)
          : null;

        if (winner?.userId === userId) {
          return winner;
        }
      }

      throw err;
    }

    // 21. Schedule expiration after the transaction commits.
    // Use the original expiry time, including when an order was reused.
    const remainingMs = Math.max(
      0,
      (order.expiresAt?.getTime() ?? Date.now()) -
      Date.now(),
    );

    scheduleOrderExpiration(
      order.id,
      userId,
      remainingMs,
    ).catch((err: unknown) => {
      logger.error("Failed to enqueue order expiration", {
        orderId: order.id,
        error:
          err instanceof Error
            ? err.message
            : String(err),
      });
    });

    return order;
  });
}

export async function getUserOrders(
  userId: string,
  limit = 20,
  offset = 0,
): Promise<{
  data: OrderListItem[];
  meta: { total: number; limit: number; offset: number; pages: number; hasMore: boolean };
}> {
  return withMetrics("order.list", async () => {
    const { data, total } = await repo.findOrdersForUser(userId, limit, offset);
    return {
      data,
      meta: { total, limit, offset, pages: Math.ceil(total / limit), hasMore: offset + limit < total },
    };
  });
}

export async function getOneOrderService(id: string, userId: string): Promise<OrderDetail> {
  return withMetrics("order.getOne", async () => {
    const order = await repo.findOrderById(id);
    // Not-found and not-yours are indistinguishable on purpose.
    if (!order || order.userId !== userId) throw notFound("Order not found");
    return order;
  });
}

/**
 * Called by the repeating sweeper. Seats are already released by TIME (a
 * pending order only holds a seat while expiresAt is in the future), so this
 * only keeps order STATUS honest for reporting and the UI.
 */
export async function expireStaleOrdersService(): Promise<number> {
  return withMetrics("order.expireStale", async () => {
    const count = await repo.expireStaleOrders();
    if (count > 0) logger.info("Expired stale unpaid orders", { count });
    return count;
  });
}
