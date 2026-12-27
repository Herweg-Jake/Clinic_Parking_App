import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { SessionStatus } from "@prisma/client";

/**
 * POST /api/admin/sessions/:id/extend
 * Extends an active session by 15 minutes.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();

    const { id } = await params;
    const session = await prisma.session.findUnique({ where: { id } });
    if (!session) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const activeStatuses: SessionStatus[] = [SessionStatus.approved_pt, SessionStatus.paid];
    if (!activeStatuses.includes(session.status)) {
      return NextResponse.json({ error: "Only active sessions can be extended" }, { status: 400 });
    }
    if (!session.expiresAt) {
      return NextResponse.json({ error: "This session has no time limit" }, { status: 400 });
    }

    // If it ran out moments ago, count from now so the driver gets the full 15 minutes.
    const base = Math.max(session.expiresAt.getTime(), Date.now());
    const newExpires = new Date(base + 15 * 60 * 1000);

    await prisma.session.update({
      where: { id },
      data: {
        expiresAt: newExpires,
        notificationSentAt: null, // so they get a warning before the new time
      },
    });

    return NextResponse.json({ ok: true, expiresAt: newExpires.toISOString() });
  } catch (err) {
    const authError = authErrorResponse(err);
    if (authError) return authError;
    console.error("Extend session error:", err);
    return NextResponse.json({ error: "Failed to extend session" }, { status: 500 });
  }
}
