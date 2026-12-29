import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { normalizePlate } from "@/lib/plates";
import { getParkingConfig } from "@/lib/config";
import { checkinSchema, formatPhoneE164 } from "@/lib/schemas";
import { SessionStatus } from "@prisma/client";
import { triggerNotificationCheck } from "@/lib/notifications";
import { getStripe } from "@/lib/stripe";
import { closeActiveSessions } from "@/lib/sessions";

// PT patients who check in with the free code are approved for this long.
// After it expires, an admin can extend the session from the admin dashboard.
const PT_CODE_APPROVAL_MINUTES = 60;

export async function POST(req: Request) {
  // Trigger notification check in background (on-demand for Hobby plan)
  triggerNotificationCheck();

  try {
    const body = await req.json();
    const parsed = checkinSchema.safeParse(body);
    if (!parsed.success) {
      // Return detailed validation errors
      const firstError = parsed.error.issues[0];
      const errorMessage = firstError?.message || "Invalid input";
      return NextResponse.json({ error: errorMessage }, { status: 400 });
    }
    const { plate, email, phone, spotLabel, parkingType, nevadaPtCode, hours } = parsed.data;

    // 1) Normalize plate and parallelize initial lookups
    const normalized = normalizePlate(plate);

    // Parallelize spot lookup and config fetch
    const [spot, config] = await Promise.all([
      prisma.spot.findUnique({ where: { label: spotLabel } }),
      getParkingConfig(),
    ]);

    if (!spot || !spot.isActive) {
      return NextResponse.json({ error: "Invalid or inactive spot" }, { status: 400 });
    }

    // Use currentRateCents which applies weekend pricing automatically
    const { currentRateCents, isWeekend } = config;

    // 2) Upsert vehicle with contact info
    const vehicle = await prisma.vehicle.upsert({
      where: { licensePlate: normalized },
      update: { ownerEmail: email || null, ownerPhone: phone || null },
      create: { licensePlate: normalized, ownerEmail: email || null, ownerPhone: phone || null },
    });

    if (parkingType === "nevada_pt") {
      // Nevada PT path: verify code
      const correctCode = await prisma.config.findUnique({ where: { key: "nevada_pt_code" } });
      const validCode = correctCode?.value || "NVPT2025"; // Default code

      if (!nevadaPtCode || nevadaPtCode.trim().toUpperCase() !== validCode.toUpperCase()) {
        return NextResponse.json(
          { error: "Invalid Nevada PT code. Please check your code and try again." },
          { status: 403 }
        );
      }

      // PT patients are approved for 1 hour. Past that, an admin can extend
      // the session from the admin dashboard.
      const ptExpiresAt = new Date(Date.now() + PT_CODE_APPROVAL_MINUTES * 60 * 1000);

      // Close prior sessions for this vehicle and spot first, then create the new
      // one. In parallel, the close could void the session just created.
      const newSession = await prisma.$transaction(async (tx) => {
        await closeActiveSessions(tx, { vehicleId: vehicle.id }, "superseded by new check-in");
        await closeActiveSessions(tx, { spotId: spot.id }, "spot taken by new user");
        return tx.session.create({
          data: {
            vehicleId: vehicle.id,
            spotId: spot.id,
            status: SessionStatus.approved_pt,
            source: "nevada_pt_code",
            expiresAt: ptExpiresAt, // Approved for 1 hour; admin can extend
            phoneNumber: null, // PT patients don't get SMS notifications
          },
        });
      });

      console.log("[PT Check-in] Session created:", {
        sessionId: newSession.id,
        vehicleId: vehicle.id,
        spotId: spot.id,
        spotLabel,
        plate: normalized,
        status: newSession.status,
        expiresAt: ptExpiresAt.toISOString(),
      });

      return NextResponse.json({
        message: `Welcome! Your parking is approved for 1 hour. If you need more time, please check with the front desk.`,
      });
    }

    // 3) Visitor path → Stripe Checkout
    const visitorHours = hours || 1; // Default to 1 hour if not specified
    const totalCents = currentRateCents * visitorHours; // Uses weekend pricing when applicable
    const totalMinutes = 60 * visitorHours; // 60 minutes per hour

    // Format phone for Twilio SMS
    const formattedPhone = phone ? formatPhoneE164(phone) : null;

    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000";

    // Whoever is in this spot now keeps their session until the payment goes
    // through; the Stripe webhook closes it then.
    const checkout = await getStripe().checkout.sessions.create({
      mode: "payment",
      success_url: `${baseUrl}/success`,
      cancel_url: `${baseUrl}/checkin?spot=${encodeURIComponent(spotLabel)}`,
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: `Parking - Spot ${spotLabel} (${visitorHours} ${visitorHours === 1 ? 'hour' : 'hours'})${isWeekend ? ' - Weekend Rate' : ''}`,
            },
            unit_amount: totalCents,
          },
          quantity: 1,
        },
      ],
      metadata: {
        plate: normalized,
        spotLabel,
        hours: String(visitorHours),
        durationMinutes: String(totalMinutes),
        phone: formattedPhone || "", // Pass phone for session creation in webhook
        email: email || "",
      },
    });

    // Track payment initiation - MUST await to ensure record exists before webhook
    try {
      await prisma.payment.create({
        data: {
          stripeCheckoutSessionId: checkout.id,
          amountCents: totalCents,
          status: "initiated",
        },
      });
    } catch (err: unknown) {
      console.error("Failed to track payment initiation:", err);
      // Continue anyway - webhook will still work with metadata
    }

    // Return redirect URL
    return NextResponse.json({ redirectUrl: checkout.url });
  } catch (err) {
    console.error("Checkin error:", err);
    const error = err instanceof Error ? err : new Error(String(err));
    return NextResponse.json({
      error: "Server error",
      message: error.message,
      details: process.env.NODE_ENV === "development" ? error.stack : undefined
    }, { status: 500 });
  }
}
