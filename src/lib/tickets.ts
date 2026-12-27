import type { Prisma } from "@prisma/client";

/** Matches tickets that haven't been deleted. Use it in every ticket query. */
export const NOT_DELETED = { deletedAt: null } satisfies Prisma.TicketWhereInput;

/**
 * Hold the ticket counter for the rest of the transaction, so only one ticket
 * is created at a time. Duplicate checks made after this can't race.
 */
export async function lockTicketCounter(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw`SELECT "count" FROM "TicketCounter" WHERE "id" = 'singleton' FOR UPDATE`;
}

/**
 * Atomically increment the TicketCounter and return the next formatted ticket code.
 * Returns codes like TKT-001, TKT-002, etc.
 */
export async function nextTicketCode(tx: Prisma.TransactionClient): Promise<string> {
  const counter = await tx.ticketCounter.update({
    where: { id: "singleton" },
    data: { count: { increment: 1 } },
  });

  return `TKT-${String(counter.count).padStart(3, "0")}`;
}
