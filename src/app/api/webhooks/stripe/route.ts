import { recordPaymentEvent } from "@/lib/payments/checkout";
import { verifyStripeWebhook } from "@/lib/payments/signatures";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    console.error("STRIPE_WEBHOOK_SECRET is not configured.");
    return Response.json({ error: "Webhook is not configured." }, { status: 503 });
  }

  const rawBody = await request.text();
  const signature = request.headers.get("stripe-signature");
  if (!verifyStripeWebhook(rawBody, signature, secret)) {
    return Response.json({ error: "Invalid Stripe signature." }, { status: 400 });
  }

  let event: {
    id?: string;
    type?: string;
    data?: { object?: Record<string, unknown> };
  };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: "Invalid webhook payload." }, { status: 400 });
  }
  if (!event.id || !event.type) {
    return Response.json({ error: "Invalid Stripe event." }, { status: 400 });
  }

  const session = event.data?.object ?? {};
  const orderId =
    typeof session.client_reference_id === "string"
      ? session.client_reference_id
      : typeof (session.metadata as Record<string, unknown> | undefined)?.orderId === "string"
        ? String((session.metadata as Record<string, unknown>).orderId)
        : "";

  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    if (!orderId) return new Response(null, { status: 200 });
    const amount = session.amount_total;
    const currency = session.currency;
    const paymentIntent = session.payment_intent;
    try {
      await recordPaymentEvent({
        provider: "stripe",
        eventId: event.id,
        orderId,
        status: session.payment_status === "paid" ? "paid" : "ignored",
        amountCents: typeof amount === "number" ? amount : undefined,
        currency: typeof currency === "string" ? currency : undefined,
        providerPaymentId: typeof paymentIntent === "string" ? paymentIntent : undefined,
      });
    } catch (error) {
      console.error("Failed to process Stripe payment event.", error);
      return Response.json({ error: "Could not process payment event." }, { status: 500 });
    }
  } else {
    const orderIdFromMetadata =
      typeof (session.metadata as Record<string, unknown> | undefined)?.orderId === "string"
        ? String((session.metadata as Record<string, unknown>).orderId)
        : orderId;
    if (event.type === "checkout.session.expired" && orderIdFromMetadata) {
      try {
        await recordPaymentEvent({
          provider: "stripe",
          eventId: event.id,
          orderId: orderIdFromMetadata,
          status: "expired",
        });
      } catch (error) {
        console.error("Failed to process expired Stripe checkout event.", error);
        return Response.json({ error: "Could not process payment event." }, { status: 500 });
      }
    }
  }

  return new Response(null, { status: 200 });
}
