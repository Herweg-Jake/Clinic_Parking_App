import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth";

/** POST /api/admin/tickets/:id/restore — undo a delete. */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
    const { id } = await params;

    const { count } = await prisma.ticket.updateMany({
      where: { id },
      data: { deletedAt: null, deletedBy: null, deleteReason: null },
    });
    if (count === 0) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const authError = authErrorResponse(err);
    if (authError) return authError;
    console.error("Restore ticket error:", err);
    return NextResponse.json({ error: "Failed to restore ticket" }, { status: 500 });
  }
}
