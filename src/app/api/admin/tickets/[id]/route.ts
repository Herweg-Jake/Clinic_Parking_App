import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth";

type Context = { params: Promise<{ id: string }> };

/** GET /api/admin/tickets/:id */
export async function GET(_req: Request, { params }: Context) {
  try {
    await requireAdmin();
    const { id } = await params;

    const ticket = await prisma.ticket.findUnique({ where: { id } });
    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }
    return NextResponse.json({ ticket });
  } catch (err) {
    const authError = authErrorResponse(err);
    if (authError) return authError;
    console.error("Get ticket error:", err);
    return NextResponse.json({ error: "Failed to load ticket" }, { status: 500 });
  }
}

/**
 * DELETE /api/admin/tickets/:id
 * Soft-deletes an unpaid ticket; undo with POST /api/admin/tickets/:id/restore.
 * Body (optional): { reason?: string }
 */
export async function DELETE(req: Request, { params }: Context) {
  try {
    const { user } = await requireAdmin();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : "";

    // Checking paidAt in the update itself means a payment that lands at the
    // same moment can't be deleted.
    const { count } = await prisma.ticket.updateMany({
      where: { id, paidAt: null, deletedAt: null },
      data: { deletedAt: new Date(), deletedBy: user.email, deleteReason: reason || null },
    });

    if (count === 0) {
      const ticket = await prisma.ticket.findUnique({ where: { id } });
      if (!ticket) {
        return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
      }
      if (ticket.paidAt && !ticket.deletedAt) {
        return NextResponse.json(
          { error: `${ticket.code} has been paid, so it can't be deleted.` },
          { status: 409 }
        );
      }
      // Already deleted: nothing left to do.
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const authError = authErrorResponse(err);
    if (authError) return authError;
    console.error("Delete ticket error:", err);
    return NextResponse.json({ error: "Failed to delete ticket" }, { status: 500 });
  }
}
