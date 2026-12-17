import { recordPaymentEvent } from "@/lib/payments/checkout";
import { verifySafepayWebhook } from "@/lib/payments/signatures";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const secret = process.env.SAFEPAY_WEBHOOK_SECRET;
  if (!secret) {
    console.error("SAFEPAY_WEBHOOK_SECRET is not configured.");
    return Response.json({ error: "Webhook is not configured." }, { status: 503 });
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-sfpy-signature");
  if (!verifySafepayWebhook(rawBody, signature, secret)) {
    return Response.json({ error: "Invalid Safepay signature." }, { status: 400 });
  }

  let event: {
    data?: {
      type?: string;
      token?: string;
      updated_at?: string;
      notification?: {
        tracker?: string;
        state?: string;
        amount?: string | number;
        currency?: string;
        metadata?: { order_id?: string };
      };
    };
  };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: "Invalid webhook payload." }, { status: 400 });
  }

  const data = event.data;
  const notification = data?.notification;
  const orderId = notification?.metadata?.order_id;
  const tracker = notification?.tracker ?? data?.token;
  if (!orderId || !tracker || !notification) return new Response(null, { status: 200 });
  const amount = Number(notification.amount);
  const status = notification.state?.toUpperCase() === "PAID" ? "paid" : "ignored";

  try {
    await recordPaymentEvent({
      provider: "safepay",
      eventId: `${data?.type ?? "payment"}:${tracker}:${notification.state ?? "unknown"}:${data?.updated_at ?? ""}`,
      orderId,
      status,
      amountCents: Number.isFinite(amount) ? Math.round(amount * 100) : undefined,
      currency: notification.currency,
      providerPaymentId: tracker,
    });
  } catch (error) {
    console.error("Failed to process Safepay payment event.", error);
    return Response.json({ error: "Could not process payment event." }, { status: 500 });
  }

  return new Response(null, { status: 200 });
}
