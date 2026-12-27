import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { clinicMonthName, startOfClinicDay, startOfClinicMonth } from "@/lib/time";

export const dynamic = "force-dynamic";

type Bucket = { total: number; today: number; month: number; transactions: number };

async function parkingRevenue(since?: Date) {
  const { _sum, _count } = await prisma.payment.aggregate({
    where: { status: "paid", ...(since ? { paidAt: { gte: since } } : {}) },
    _sum: { amountCents: true },
    _count: true,
  });
  return { cents: _sum.amountCents ?? 0, count: _count };
}

// Deleted tickets aren't filtered out: only unpaid tickets can be deleted, so a
// deleted ticket with a payment was paid afterwards, and that money was received.
async function ticketRevenue(since?: Date) {
  const { _sum, _count } = await prisma.ticket.aggregate({
    where: { paidAt: since ? { gte: since } : { not: null } },
    _sum: { amountCents: true },
    _count: true,
  });
  return { cents: _sum.amountCents ?? 0, count: _count };
}

async function summarize(
  revenue: (since?: Date) => Promise<{ cents: number; count: number }>,
  now: Date
): Promise<Bucket> {
  const [total, today, month] = await Promise.all([
    revenue(),
    revenue(startOfClinicDay(now)),
    revenue(startOfClinicMonth(now)),
  ]);
  return {
    total: total.cents / 100,
    today: today.cents / 100,
    month: month.cents / 100,
    transactions: total.count,
  };
}

/**
 * GET /api/admin/revenue
 * Returns parking, ticket, and combined revenue. "Today" and "month" are the
 * calendar day and calendar month in clinic time.
 */
export async function GET() {
  try {
    await requireAdmin();

    const now = new Date();
    const [parking, tickets] = await Promise.all([
      summarize(parkingRevenue, now),
      summarize(ticketRevenue, now),
    ]);
    const combined: Bucket = {
      total: parking.total + tickets.total,
      today: parking.today + tickets.today,
      month: parking.month + tickets.month,
      transactions: parking.transactions + tickets.transactions,
    };

    return NextResponse.json({ parking, tickets, combined, monthName: clinicMonthName(now) });
  } catch (err) {
    const authError = authErrorResponse(err);
    if (authError) return authError;
    console.error("Revenue error:", err);
    return NextResponse.json({ error: "Failed to load revenue" }, { status: 500 });
  }
}
