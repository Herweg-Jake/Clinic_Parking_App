import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { NOT_DELETED } from "@/lib/tickets";

/**
 * GET /api/tickets/list
 *   ?plate=ABC            plate contains
 *   &status=paid|unpaid
 *   &officer=<id>|none    "none" = tickets not linked to an officer
 *   &deleted=true         deleted tickets instead of live ones
 */
export async function GET(req: Request) {
  try {
    await requireAdmin();

    const { searchParams } = new URL(req.url);
    const plate = searchParams.get("plate")?.trim().toUpperCase();
    const status = searchParams.get("status");
    const officer = searchParams.get("officer");
    const showDeleted = searchParams.get("deleted") === "true";

    const where: Prisma.TicketWhereInput = showDeleted
      ? { deletedAt: { not: null } }
      : { ...NOT_DELETED };

    if (plate) where.plate = { contains: plate };
    if (status === "paid") where.paidAt = { not: null };
    else if (status === "unpaid") where.paidAt = null;
    if (officer) where.officerId = officer === "none" ? null : officer;

    // Stats cover all live tickets, ignoring the filters. The per-plate counts
    // (_all = tickets, paidAt = paid tickets) back both the tow-candidate total
    // and the flag on each row.
    const [tickets, plateStats, collected] = await Promise.all([
      prisma.ticket.findMany({
        where,
        orderBy: { issuedAt: "desc" },
        include: { officer: { select: { name: true } } },
      }),
      prisma.ticket.groupBy({
        by: ["plate"],
        where: NOT_DELETED,
        _count: { _all: true, paidAt: true },
      }),
      // Includes any ticket paid after it was deleted: that money was collected.
      prisma.ticket.aggregate({
        _sum: { amountCents: true },
        where: { paidAt: { not: null } },
      }),
    ]);

    let totalIssued = 0;
    let totalUnpaid = 0;
    const towPlates = new Set<string>();
    for (const { plate, _count } of plateStats) {
      const unpaid = _count._all - _count.paidAt;
      totalIssued += _count._all;
      totalUnpaid += unpaid;
      // Tow candidate: 2+ tickets, at least one of them unpaid.
      if (_count._all >= 2 && unpaid >= 1) towPlates.add(plate);
    }

    return NextResponse.json({
      tickets: tickets.map((t) => ({
        ...t,
        flagged: !t.deletedAt && towPlates.has(t.plate),
      })),
      stats: {
        totalIssued,
        totalUnpaid,
        totalCollectedCents: collected._sum.amountCents ?? 0,
        towCandidates: towPlates.size,
      },
    });
  } catch (err) {
    const authError = authErrorResponse(err);
    if (authError) return authError;
    console.error("List tickets error:", err);
    return NextResponse.json({ error: "Failed to list tickets" }, { status: 500 });
  }
}
