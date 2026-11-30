-- CreateTable
CREATE TABLE "CohortSeatPurchase" (
    "id" TEXT NOT NULL,
    "cohortMemberId" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "purchasedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CohortSeatPurchase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CohortSeatPurchase_orderItemId_key"
ON "CohortSeatPurchase"("orderItemId");

-- CreateIndex
CREATE INDEX "CohortSeatPurchase_cohortMemberId_idx"
ON "CohortSeatPurchase"("cohortMemberId");

-- AddForeignKey
ALTER TABLE "CohortSeatPurchase"
ADD CONSTRAINT "CohortSeatPurchase_cohortMemberId_fkey"
FOREIGN KEY ("cohortMemberId")
REFERENCES "CohortMember"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CohortSeatPurchase"
ADD CONSTRAINT "CohortSeatPurchase_orderItemId_fkey"
FOREIGN KEY ("orderItemId")
REFERENCES "OrderItem"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill existing cohort seat purchase provenance.
-- Historical purchasedAt uses Order.createdAt as an approximation
-- because neither Order nor Payment stores the actual paid timestamp.

INSERT INTO "CohortSeatPurchase" (
    "id",
    "cohortMemberId",
    "orderItemId",
    "purchasedAt"
)
SELECT
    gen_random_uuid()::text,
    cm."id",
    cm."orderItemId",
    o."createdAt"
FROM "CohortMember" cm
INNER JOIN "OrderItem" oi
    ON oi."id" = cm."orderItemId"
INNER JOIN "Order" o
    ON o."id" = oi."orderId"
WHERE cm."orderItemId" IS NOT NULL
ON CONFLICT ("orderItemId") DO NOTHING;