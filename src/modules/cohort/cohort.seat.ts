
/**
 * cohort.seat.ts
 * Fulfillment of a cohort seat inside the payment transaction.
 *
 * Purchase-time snapshots determine the commercial benefits granted.
 * Live cohort/offer state determines whether fulfillment is still allowed.
 *
 * Capacity is enforced under the cohort advisory lock.
 * StudentProfile is NEVER created here.
 */

import type { Prisma } from "@prisma/client";
import logger from "@/utils/logger";
import * as cohortRepo from "./cohort.repo";
import { grantCohortSeatEnrollment } from "../enrollment/enrollment.commands";

const DAY_MS = 86_400_000;

export type SeatIneligibleReason =
  | "NO_STUDENT_PROFILE"
  | "STUDENT_NOT_ACTIVE"
  | "MEMBER_SUSPENDED"
  | "MEMBER_REMOVED"
  | "MEMBER_EXPIRED"
  | "MEMBER_COMPLETED";

export type SeatOutcome =
  | {
    kind: "joined" | "already_member";
    cohortId: string;
    newEnrollments: { id: string; courseId: string }[];
  }
  | { kind: "full"; cohortId: string }
  | { kind: "offer_unavailable"; cohortId: string }
  | { kind: "ineligible"; cohortId: string; reason: SeatIneligibleReason };

export async function fulfillCohortSeat(
  tx: Prisma.TransactionClient,
  p: {
    userId: string;
    offerId: string;
    orderItemId: string;
    bonusDays: number;
    includesCourseAccess: boolean | null;
    includedCourseIds: string[];
    cohortEndsAt: Date | null;
  },
): Promise<SeatOutcome> {
  // Read only the cohort ID needed to acquire the lock.
  const initialOffer = await tx.cohortOffer.findUniqueOrThrow({
    where: { id: p.offerId },
    select: { cohortId: true },
  });

  await cohortRepo.lockCohort(tx, initialOffer.cohortId);

  // Re-read all relevant state after acquiring the lock.
  const offer = await tx.cohortOffer.findUniqueOrThrow({
    where: { id: p.offerId },
    select: {
      includesCourseAccess: true,
      isActive: true,
      opensAt: true,
      closesAt: true,
      cohort: {
        select: {
          id: true,
          endsAt: true,
          capacity: true,
          status: true,
          deletedAt: true,
          courses: {
            select: { courseId: true },
            orderBy: { courseId: "asc" },
          },
        },
      },
    },
  });

  const cohort = offer.cohort;
  const now = new Date();

  // Defensive: offer/cohort may have closed between checkout and payment.
  // Payment is already claimed as PAID upstream; record an anomaly instead
  // of granting an unavailable seat.
  if (
    cohort.deletedAt ||
    !["UPCOMING", "ACTIVE"].includes(cohort.status) ||
    !offer.isActive ||
    (offer.opensAt && offer.opensAt > now) ||
    (offer.closesAt && offer.closesAt < now)
  ) {
    logger.error(
      "payment.anomaly.offer_unavailable: seat offer no longer purchasable at fulfillment",
      {
        userId: p.userId,
        cohortId: cohort.id,
        orderItemId: p.orderItemId,
        offerActive: offer.isActive,
        cohortStatus: cohort.status,
        deletedAt: cohort.deletedAt,
      },
    );

    return { kind: "offer_unavailable", cohortId: cohort.id };
  }

  const profile = await tx.studentProfile.findUnique({
    where: { userId: p.userId },
    select: { id: true, status: true },
  });

  if (!profile) {
    logger.error("payment.anomaly.student_ineligible: no StudentProfile for seat", {
      userId: p.userId,
      cohortId: cohort.id,
      orderItemId: p.orderItemId,
    });

    return {
      kind: "ineligible",
      cohortId: cohort.id,
      reason: "NO_STUDENT_PROFILE",
    };
  }

  if (profile.status !== "ACTIVE") {
    logger.error("payment.anomaly.student_ineligible: StudentProfile not ACTIVE", {
      userId: p.userId,
      cohortId: cohort.id,
      orderItemId: p.orderItemId,
      status: profile.status,
    });

    return {
      kind: "ineligible",
      cohortId: cohort.id,
      reason: "STUDENT_NOT_ACTIVE",
    };
  }

  const existing = await tx.cohortMember.findUnique({
    where: { cohortId_userId: { cohortId: cohort.id, userId: p.userId } },
    select: { id: true, status: true, orderItemId: true },
  });

  // Never silently reactivate suspended or terminal membership.
  if (existing && existing.status !== "ACTIVE") {
    const reasonByStatus = {
      SUSPENDED: "MEMBER_SUSPENDED",
      REMOVED: "MEMBER_REMOVED",
      EXPIRED: "MEMBER_EXPIRED",
      COMPLETED: "MEMBER_COMPLETED",
    } as const;

    const reason = reasonByStatus[existing.status];

    logger.error("payment.anomaly.membership_ineligible: existing membership cannot be reactivated", {
      userId: p.userId,
      cohortId: cohort.id,
      orderItemId: p.orderItemId,
      membershipStatus: existing.status,
    });

    return {
      kind: "ineligible",
      cohortId: cohort.id,
      reason,
    };
  }

  // New orders have a non-null includesCourseAccess snapshot.
  // Null identifies legacy orders that predate purchase snapshots.
  const hasPurchaseSnapshot = p.includesCourseAccess !== null;

  const includesCourseAccess = hasPurchaseSnapshot
    ? p.includesCourseAccess!
    : offer.includesCourseAccess;

  const includedCourseIds = hasPurchaseSnapshot
    ? p.includedCourseIds
    : cohort.courses.map(({ courseId }) => courseId);

  const purchasedCohortEndsAt = hasPurchaseSnapshot
    ? p.cohortEndsAt
    : cohort.endsAt;

  let membershipId: string;
  let kind: "joined" | "already_member" = "already_member";

  if (!existing) {
    // The order has already transitioned to PAID, so its own pending hold
    // no longer counts. Other unexpired pending holds still occupy capacity.
    const taken = await cohortRepo.countSeatsInUse(tx, cohort.id);

    if (cohort.capacity !== null && taken >= cohort.capacity) {
      return { kind: "full", cohortId: cohort.id };
    }

    const member = await tx.cohortMember.create({
      data: {
        cohortId: cohort.id,
        userId: p.userId,
        status: "ACTIVE",
        source: "PURCHASE",
        orderItemId: p.orderItemId,
        expiresAt: purchasedCohortEndsAt,
      },
      select: { id: true }
    });

    membershipId = member.id;

    kind = "joined";
  } else {
    membershipId = existing.id;
    kind = "already_member";
    // Idempotent: attach orderItemId only if missing.
    // Never rewrite source or an existing orderItemId.
    if (!existing.orderItemId) {
      await tx.cohortMember.update({
        where: { id: existing.id },
        data: { orderItemId: p.orderItemId },
      });
    }
  }

  const existingPurchase = await tx.cohortSeatPurchase.findUnique({
    where: { orderItemId: p.orderItemId },
    select: {
      id: true,
      cohortMemberId: true,
    },
  });

  if (existingPurchase) {
    if (existingPurchase.cohortMemberId !== membershipId) {
      logger.error("payment.anomaly.seat_purchase_membership_mismatch", {
        orderItemId: p.orderItemId,
        expectedMembershipId: membershipId,
        actualMembershipId: existingPurchase.cohortMemberId,
      });

      throw new Error("COHORT_SEAT_PURCHASE_MEMBERSHIP_MISMATCH");
    }
  } else {
    await tx.cohortSeatPurchase.create({
      data: {
        cohortMemberId: membershipId,
        orderItemId: p.orderItemId,
      },
    });
  }

  const newEnrollments: { id: string; courseId: string }[] = [];

  if (includesCourseAccess) {
    const until = purchasedCohortEndsAt
      ? new Date(purchasedCohortEndsAt.getTime() + p.bonusDays * DAY_MS)
      : null;

    if (!until) {
      logger.warn("COHORT_MISSING_END_DATE: bundled access has no expiry", {
        cohortId: cohort.id,
        orderItemId: p.orderItemId,
      });
    }

    for (const courseId of includedCourseIds) {
      const result = await grantCohortSeatEnrollment(tx, {
        userId: p.userId,
        courseId,
        cohortId: cohort.id,
        until,
      });

      if (result.isNew) {
        newEnrollments.push({ id: result.id, courseId });
      }
    }
  }

  return { kind, cohortId: cohort.id, newEnrollments };
}
