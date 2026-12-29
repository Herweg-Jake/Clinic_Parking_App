-- Soft delete, duplicate-submission guard, and officer link for tickets.
-- Every column is nullable, so the previous app version keeps working while
-- the new one deploys.
ALTER TABLE "Ticket" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "Ticket" ADD COLUMN "deletedBy" TEXT;
ALTER TABLE "Ticket" ADD COLUMN "deleteReason" TEXT;
ALTER TABLE "Ticket" ADD COLUMN "requestId" TEXT;
ALTER TABLE "Ticket" ADD COLUMN "officerId" TEXT;

-- Link existing tickets to officers by the badge number printed on them.
-- Tickets with no badge, or whose officer no longer exists, stay unlinked.
UPDATE "Ticket"
SET "officerId" = "Officer"."id"
FROM "Officer"
WHERE "Ticket"."citedByBadge" = "Officer"."badgeNumber";

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_requestId_key" ON "Ticket"("requestId");
CREATE INDEX "Ticket_officerId_idx" ON "Ticket"("officerId");

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_officerId_fkey" FOREIGN KEY ("officerId") REFERENCES "Officer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
