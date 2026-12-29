import Stripe from "stripe";

let client: Stripe | null = null;

/**
 * Shared Stripe client, created on first use. Creating it when a file loads
 * would make `next build` fail anywhere STRIPE_SECRET_KEY isn't set.
 */
export function getStripe(): Stripe {
  if (!client) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error("STRIPE_SECRET_KEY is not configured");
    client = new Stripe(key); // use account default API version
  }
  return client;
}
