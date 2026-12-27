import { Prisma, SessionStatus } from "@prisma/client";

/** Void every active session matching `where`. Run it before creating the replacement. */
export async function closeActiveSessions(
  tx: Prisma.TransactionClient,
  where: { vehicleId: string } | { spotId: string },
  notes: string
): Promise<void> {
  await tx.session.updateMany({
    where: {
      ...where,
      status: { in: [SessionStatus.approved_pt, SessionStatus.paid] },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    data: { status: SessionStatus.void, notes },
  });
}
