import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { lockTicketCounter, nextTicketCode, NOT_DELETED } from "@/lib/tickets";
import { normalizePlate } from "@/lib/plates";
import { formatClinicTime, startOfClinicDay } from "@/lib/time";

const VALID_REASONS = ["failure_to_pay", "unauthorized_business_hours"];

/**
 * POST /api/tickets/create
 *
 * Guards against repeat entries, which would otherwise flag a vehicle for towing:
 * - `requestId`: resending the same ID returns the ticket it already created.
 * - Same plate already ticketed today: responds 409 with the earlier ticket in
 *   `duplicate`, unless `allowDuplicate` is true.
 */
export async function POST(req: Request) {
  try {
    const { user } = await requireAdmin();

    const body = await req.json();
    const { spot, plate, amountCents, notes, officerId, reason, allowDuplicate } = body;

    if (typeof spot !== "string" || typeof plate !== "string" || !spot.trim() || !plate.trim() || !amountCents) {
      return NextResponse.json(
        { error: "Spot, plate, and fine amount are required" },
        { status: 400 }
      );
    }

    if (typeof amountCents !== "number" || amountCents < 100) {
      return NextResponse.json(
        { error: "Fine amount must be at least $1.00" },
        { status: 400 }
      );
    }

    const requestId =
      typeof body.requestId === "string" && body.requestId ? body.requestId.slice(0, 64) : null;
    const normalizedReason = VALID_REASONS.includes(reason) ? (reason as string) : null;

    let officer: { id: string; badgeNumber: string } | null = null;
    if (typeof officerId === "string" && officerId.trim()) {
      officer = await prisma.officer.findUnique({
        where: { id: officerId },
        select: { id: true, badgeNumber: true },
      });
      if (!officer) {
        return NextResponse.json({ error: "Selected officer not found" }, { status: 400 });
      }
    }

    const normalizedPlate = normalizePlate(plate);

    const { ticket, duplicate } = await prisma.$transaction(async (tx) => {
      await lockTicketCounter(tx);

      if (requestId) {
        const alreadyCreated = await tx.ticket.findUnique({ where: { requestId } });
        if (alreadyCreated) return { ticket: alreadyCreated, duplicate: null };
      }

      if (allowDuplicate !== true) {
        const earlierToday = await tx.ticket.findFirst({
          where: { ...NOT_DELETED, plate: normalizedPlate, issuedAt: { gte: startOfClinicDay() } },
          orderBy: { issuedAt: "desc" },
          select: { id: true, code: true, spot: true, issuedAt: true },
        });
        if (earlierToday) return { ticket: null, duplicate: earlierToday };
      }

      const created = await tx.ticket.create({
        data: {
          code: await nextTicketCode(tx),
          plate: normalizedPlate,
          spot: spot.trim().toUpperCase(),
          amountCents,
          notes: typeof notes === "string" ? notes.trim() || null : null,
          issuedBy: user.email,
          officerId: officer?.id ?? null,
          citedByBadge: officer?.badgeNumber ?? null,
          reason: normalizedReason,
          requestId,
        },
      });
      return { ticket: created, duplicate: null };
    });

    if (duplicate) {
      return NextResponse.json(
        {
          error: `${normalizedPlate} was already ticketed today at ${formatClinicTime(duplicate.issuedAt)} (${duplicate.code}).`,
          duplicate,
        },
        { status: 409 }
      );
    }

    return NextResponse.json({ ticket });
  } catch (err) {
    const authError = authErrorResponse(err);
    if (authError) return authError;
    console.error("Create ticket error:", err);
    return NextResponse.json({ error: "Failed to create ticket" }, { status: 500 });
  }
}
