import Stripe from "stripe";
import { Prisma, SessionStatus } from "@prisma/client";
import { prisma } from "./prisma";
import { getParkingConfig } from "./config";
import { closeActiveSessions } from "./sessions";

/**
 * Applies completed Stripe checkouts to our database.
 *
 * Used by both the webhook and the admin "Sync Stripe" button. Stripe can
 * deliver the same checkout more than once, and the button re-reads checkouts
 * the webhook already handled, so everything here is safe to run repeatedly:
 * it never moves an existing payment date, never extends a session twice, and
 * never turns a refunded payment back into a paid one.
 */
export type CheckoutOutcome =
  | { status: "already_ok" }
  | { status: "skipped"; reason: string }
  | {
      status: "session_created" | "session_extended";
      sessionId: string;
      plate: string;
      spotLabel: string;
      phone: string | null;
      expiresAt: Date;
    }
  | { status: "ticket_paid"; ticketCode: string };

export async function applyCompletedCheckout(
  cs: Stripe.Checkout.Session,
  options: { paidAt: Date; notes?: string }
): Promise<CheckoutOutcome> {
  switch (cs.metadata?.type) {
    case "ticket_payment":
      return applyTicketCheckout(cs, options.paidAt);
    case "extension":
      return applyExtensionCheckout(cs, options.paidAt);
    default:
      return applyParkingCheckout(cs, options);
  }
}

/**
 * Make sure the Payment row for this checkout exists and is marked paid.
 * `newlyPaid` is false if an earlier run already did that. Updating the row
 * also locks it, so concurrent deliveries of one checkout run one at a time.
 */
async function recordPayment(
  tx: Prisma.TransactionClient,
  cs: Stripe.Checkout.Session,
  paidAt: Date
) {
  const where = { stripeCheckoutSessionId: cs.id };
  const { count } = await tx.payment.updateMany({
    where: { ...where, status: { in: ["initiated", "failed"] } },
    data: { status: "paid", paidAt },
  });

  const existing = await tx.payment.findUnique({
    where,
    select: { id: true, status: true, session: { select: { id: true } } },
  });
  if (existing) return { payment: existing, newlyPaid: count > 0 };

  // The row is normally written when checkout starts, but that can fail.
  const { id, status } = await tx.payment.create({
    data: { ...where, amountCents: cs.amount_total ?? 0, status: "paid", paidAt },
  });
  return { payment: { id, status, session: null }, newlyPaid: true };
}

async function applyTicketCheckout(
  cs: Stripe.Checkout.Session,
  paidAt: Date
): Promise<CheckoutOutcome> {
  const ticketId = cs.metadata?.ticketId;
  if (!ticketId) return { status: "skipped", reason: "checkout missing ticketId metadata" };

  const { count } = await prisma.ticket.updateMany({
    where: { id: ticketId, paidAt: null },
    data: { paidAt },
  });

  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) return { status: "skipped", reason: `ticket ${ticketId} not found` };
  if (count === 0) return { status: "already_ok" };
  if (ticket.deletedAt) {
    // Checkout was opened before the ticket was deleted.
    console.warn(`[Stripe] Payment received for deleted ticket ${ticket.code}; it may need a refund`);
  }
  return { status: "ticket_paid", ticketCode: ticket.code };
}

async function applyExtensionCheckout(
  cs: Stripe.Checkout.Session,
  paidAt: Date
): Promise<CheckoutOutcome> {
  const sessionId = cs.metadata?.sessionId;
  if (!sessionId) return { status: "skipped", reason: "checkout missing sessionId metadata" };
  const durationMinutes = Number(cs.metadata?.durationMinutes) || 60;

  return prisma.$transaction(async (tx): Promise<CheckoutOutcome> => {
    const { newlyPaid } = await recordPayment(tx, cs, paidAt);
    if (!newlyPaid) return { status: "already_ok" };

    const session = await tx.session.findUnique({
      where: { id: sessionId },
      include: { spot: true, vehicle: true },
    });
    // "expired" is allowed: the session may have run out while the customer was
    // on the Stripe page, and they have paid for more time.
    const extendable: SessionStatus[] = [SessionStatus.paid, SessionStatus.expired];
    if (!session || !extendable.includes(session.status)) {
      console.error("[Stripe] Extension paid but session can't be extended:", {
        checkoutId: cs.id,
        sessionId,
        status: session?.status ?? "missing",
      });
      return { status: "skipped", reason: `session ${sessionId} can't be extended` };
    }

    // Add time from the current expiration or the payment, whichever is later.
    const base = session.expiresAt && session.expiresAt > paidAt ? session.expiresAt : paidAt;
    const expiresAt = new Date(base.getTime() + durationMinutes * 60 * 1000);

    await tx.session.update({
      where: { id: sessionId },
      data: {
        expiresAt,
        notificationSentAt: null, // so they get another warning
        ...(expiresAt > new Date() ? { status: SessionStatus.paid } : {}),
      },
    });

    if (cs.metadata?.extensionToken) {
      await tx.extensionToken.updateMany({
        where: { token: cs.metadata.extensionToken, usedAt: null },
        data: { usedAt: new Date() },
      });
    }

    return {
      status: "session_extended",
      sessionId,
      plate: session.vehicle.licensePlate,
      spotLabel: session.spot.label,
      phone: cs.metadata?.phone || null,
      expiresAt,
    };
  });
}

async function applyParkingCheckout(
  cs: Stripe.Checkout.Session,
  { paidAt, notes }: { paidAt: Date; notes?: string }
): Promise<CheckoutOutcome> {
  const plate = String(cs.metadata?.plate || "").trim();
  const spotLabel = String(cs.metadata?.spotLabel || "").trim();
  if (!plate || !spotLabel) {
    return { status: "skipped", reason: "checkout missing plate/spotLabel metadata" };
  }
  const phone = cs.metadata?.phone || null;
  const email = cs.metadata?.email || null;
  const durationMinutes =
    Number(cs.metadata?.durationMinutes) || (await getParkingConfig()).durationMinutes;

  return prisma.$transaction(async (tx): Promise<CheckoutOutcome> => {
    const { payment } = await recordPayment(tx, cs, paidAt);
    if (payment.session) return { status: "already_ok" };
    if (payment.status !== "paid") {
      return { status: "skipped", reason: `payment is ${payment.status}` };
    }

    const spot = await tx.spot.findUnique({ where: { label: spotLabel } });
    if (!spot) return { status: "skipped", reason: `spot ${spotLabel} not found` };

    const vehicle = await tx.vehicle.upsert({
      where: { licensePlate: plate },
      update: { ownerEmail: email || undefined, ownerPhone: phone || undefined },
      create: { licensePlate: plate, ownerEmail: email, ownerPhone: phone },
    });

    // Time runs from the payment, not from now, so a late delivery doesn't
    // hand out extra parking.
    const now = new Date();
    const expiresAt = new Date(paidAt.getTime() + durationMinutes * 60 * 1000);

    // Close other active sessions for this vehicle or spot — unless this one
    // has already run out, in which case whoever is parked there now stays.
    if (expiresAt > now) {
      await closeActiveSessions(tx, { vehicleId: vehicle.id }, "superseded by paid session");
      await closeActiveSessions(tx, { spotId: spot.id }, "spot taken by new user");
    }

    const session = await tx.session.create({
      data: {
        vehicleId: vehicle.id,
        spotId: spot.id,
        status: SessionStatus.paid,
        source: "visitor_payment",
        startedAt: paidAt,
        expiresAt,
        phoneNumber: phone,
        paymentId: payment.id,
        notes,
      },
    });

    return { status: "session_created", sessionId: session.id, plate, spotLabel, phone, expiresAt };
  });
}

export type ReconcileResult = {
  scanned: number;
  alreadyOk: number;
  created: number;
  extended: number;
  skipped: number;
  errors: { checkoutId: string; error: string }[];
  createdSessions: { checkoutId: string; sessionId: string; plate: string; spotLabel: string }[];
  ticketsPaid: string[];
};

/**
 * Scan recent Stripe checkouts and apply any that were paid but never reached
 * us (missed webhook deliveries).
 */
export async function reconcileRecentCheckouts(
  stripe: Stripe,
  options: { sinceUnix?: number; limit?: number } = {}
): Promise<ReconcileResult> {
  const { sinceUnix, limit = 100 } = options;

  const list = await stripe.checkout.sessions.list({
    limit: Math.min(limit, 100),
    status: "complete", // so abandoned checkouts don't use up the limit
    ...(sinceUnix ? { created: { gte: sinceUnix } } : {}),
  });

  return reconcileCheckouts(list.data);
}

export async function reconcileCheckouts(
  checkouts: Stripe.Checkout.Session[]
): Promise<ReconcileResult> {
  const result: ReconcileResult = {
    scanned: 0,
    alreadyOk: 0,
    created: 0,
    extended: 0,
    skipped: 0,
    errors: [],
    createdSessions: [],
    ticketsPaid: [],
  };

  for (const cs of checkouts) {
    result.scanned += 1;
    if (cs.payment_status !== "paid") {
      result.skipped += 1;
      continue;
    }
    try {
      const outcome = await applyCompletedCheckout(cs, {
        // The checkout object has no payment time; creation is the closest.
        paidAt: new Date(cs.created * 1000),
        notes: "Reconciled from Stripe (webhook missed)",
      });
      switch (outcome.status) {
        case "already_ok":
          result.alreadyOk += 1;
          break;
        case "skipped":
          result.skipped += 1;
          break;
        case "ticket_paid":
          result.ticketsPaid.push(outcome.ticketCode);
          break;
        case "session_extended":
          result.extended += 1;
          break;
        case "session_created":
          result.created += 1;
          result.createdSessions.push({
            checkoutId: cs.id,
            sessionId: outcome.sessionId,
            plate: outcome.plate,
            spotLabel: outcome.spotLabel,
          });
          break;
      }
    } catch (err) {
      result.errors.push({
        checkoutId: cs.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return result;
}
