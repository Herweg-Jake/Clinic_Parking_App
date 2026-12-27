import { NextResponse } from "next/server";
import Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { applyCompletedCheckout } from "@/lib/stripe-sync";
import { sendParkingConfirmation, sendExtensionConfirmation, isTwilioConfigured } from "@/lib/sms";
import { buildStatusUrl } from "@/lib/tokens";

export const dynamic = "force-dynamic"; // ensure it runs as a serverless fn

export async function POST(req: Request) {
  const sig = req.headers.get("stripe-signature");
  const secret = process.env.STRIPE_WEBHOOK_SECRET || "";
  const stripe = getStripe();

  const rawBody = await req.text();
  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(rawBody, sig!, secret);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new NextResponse(`Webhook Error: ${message}`, { status: 400 });
  }

  // Handle abandoned or failed checkouts — clean up stale "initiated" payment records
  if (
    event.type === "checkout.session.expired" ||
    event.type === "checkout.session.async_payment_failed"
  ) {
    const cs = event.data.object as Stripe.Checkout.Session;
    await prisma.payment.updateMany({
      where: { stripeCheckoutSessionId: cs.id, status: "initiated" },
      data: { status: "failed" },
    });
    console.log(`[Stripe Webhook] Marked payment as failed for ${event.type}:`, cs.id);
    return NextResponse.json({ received: true });
  }

  if (event.type === "checkout.session.completed") {
    const cs = event.data.object as Stripe.Checkout.Session;

    // event.created is the same on every redelivery, unlike the current time.
    // If this throws, the 500 makes Stripe send the event again.
    const outcome = await applyCompletedCheckout(cs, {
      paidAt: new Date(event.created * 1000),
    });

    if (outcome.status === "skipped") {
      console.error("[Stripe Webhook] Checkout not applied:", cs.id, outcome.reason);
      return NextResponse.json({ received: true, error: outcome.reason });
    }
    console.log(`[Stripe Webhook] ${outcome.status}:`, cs.id);

    if (
      (outcome.status === "session_created" || outcome.status === "session_extended") &&
      outcome.phone &&
      isTwilioConfigured()
    ) {
      const send =
        outcome.status === "session_created" ? sendParkingConfirmation : sendExtensionConfirmation;
      send(
        outcome.phone,
        outcome.spotLabel,
        outcome.expiresAt,
        buildStatusUrl(outcome.sessionId)
      ).catch((err) => console.error("Failed to send confirmation SMS:", err));
    }
  }

  return NextResponse.json({ received: true });
}
