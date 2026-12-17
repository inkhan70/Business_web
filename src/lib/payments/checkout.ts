import "server-only";
import { createHash, randomBytes, randomUUID } from "crypto";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase-admin";

export type PaymentProvider = "stripe" | "safepay";
type CartLineRequest = {
  productId: string;
  varietyId: string;
  quantity: number;
};

type CheckoutRequest = {
  items: CartLineRequest[];
  deliveryAddress: {
    address: string;
    city: string;
    state: string;
  };
};

type PaymentItem = {
  productId: string;
  productName: string;
  varietyId: string;
  varietyName: string;
  quantity: number;
  price: number;
  image: string;
};

type PendingPayment = {
  id: string;
  buyerId: string;
  buyerName: string;
  businessId: string;
  items: PaymentItem[];
  deliveryAddress: string;
  subtotalCents: number;
  totalCents: number;
  provider: PaymentProvider;
};

class CheckoutError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new CheckoutError(`Server configuration is missing ${name}.`, 503);
  return value;
}

function getAppBaseUrl(): string {
  const value = requiredEnv("APP_BASE_URL");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CheckoutError("APP_BASE_URL must be an absolute URL.", 503);
  }
  if (url.protocol !== "https:" && process.env.NODE_ENV === "production") {
    throw new CheckoutError("APP_BASE_URL must use HTTPS in production.", 503);
  }
  return url.origin;
}

async function authenticate(request: Request): Promise<{ uid: string; email: string }> {
  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer (.+)$/);
  if (!match) throw new CheckoutError("Sign in before checking out.", 401);

  try {
    const decoded = await adminAuth.verifyIdToken(match[1]);
    return { uid: decoded.uid, email: decoded.email ?? "" };
  } catch {
    throw new CheckoutError("Your sign-in has expired. Please sign in again.", 401);
  }
}

function validateAddress(value: CheckoutRequest["deliveryAddress"]): string {
  if (
    !value ||
    typeof value.address !== "string" ||
    typeof value.city !== "string" ||
    typeof value.state !== "string"
  ) {
    throw new CheckoutError("Provide a complete delivery address.", 400);
  }

  const address = value.address.trim();
  const city = value.city.trim();
  const state = value.state.trim();
  if (!address || !city || !state || address.length > 200 || city.length > 100 || state.length > 100) {
    throw new CheckoutError("Provide a valid delivery address.", 400);
  }
  return `${address}, ${city}, ${state}`;
}

async function createPendingPayment(
  uid: string,
  email: string,
  requestBody: CheckoutRequest,
  provider: PaymentProvider,
): Promise<PendingPayment> {
  if (
    !Array.isArray(requestBody?.items) ||
    requestBody.items.length === 0 ||
    requestBody.items.length > 20
  ) {
    throw new CheckoutError("Your cart is empty or contains too many items.", 400);
  }

  const deliveryAddress = validateAddress(requestBody.deliveryAddress);
  const buyerSnapshot = await adminDb.collection("users").doc(uid).get();
  if (!buyerSnapshot.exists) {
    throw new CheckoutError("Your user profile could not be found.", 400);
  }
  const buyer = buyerSnapshot.data() ?? {};

  const cartLines = requestBody.items.map((item) => {
    if (
      !item ||
      typeof item.productId !== "string" ||
      typeof item.varietyId !== "string" ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 99
    ) {
      throw new CheckoutError("Your cart contains an invalid item.", 400);
    }
    return item;
  });

  const productSnapshots = await Promise.all(
    [...new Set(cartLines.map((item) => item.productId))].map((id) =>
      adminDb.collection("products").doc(id).get(),
    ),
  );
  const products = new Map(
    productSnapshots.map((snapshot) => [snapshot.id, snapshot.data()]),
  );

  const businessIds = new Set<string>();
  const items = cartLines.map((line): PaymentItem => {
    const product = products.get(line.productId);
    const variety = product?.varieties?.find(
      (candidate: { id?: string }) => candidate.id === line.varietyId,
    );
    if (!product || !variety || typeof product.userId !== "string") {
      throw new CheckoutError("A product in your cart is no longer available.", 400);
    }
    businessIds.add(product.userId);

    const numericPrice = Number(variety.price);
    const priceCents = Math.round(numericPrice * 100);
    if (!Number.isFinite(numericPrice) || priceCents <= 0 || priceCents > 100_000_000) {
      throw new CheckoutError("A product in your cart has an invalid price.", 400);
    }

    return {
      productId: line.productId,
      productName: String(product.name ?? "Product"),
      varietyId: line.varietyId,
      varietyName: String(variety.name ?? "Item"),
      quantity: line.quantity,
      price: priceCents / 100,
      image: typeof variety.image === "string" ? variety.image : "",
    };
  });

  if (businessIds.size !== 1) {
    throw new CheckoutError("Please check out items from one business at a time.", 400);
  }
  const businessId = [...businessIds][0];
  if (businessId === uid) {
    throw new CheckoutError("You cannot place an order with your own business.", 400);
  }
  if (!(await adminDb.collection("users").doc(businessId).get()).exists) {
    throw new CheckoutError("The business owner profile could not be found.", 400);
  }

  const subtotalCents = items.reduce(
    (total, item) => total + Math.round(item.price * 100) * item.quantity,
    0,
  );
  const totalCents = subtotalCents + 500;
  if (!Number.isSafeInteger(totalCents) || totalCents > 100_000_000) {
    throw new CheckoutError("The cart total is outside the supported range.", 400);
  }

  const payment: PendingPayment = {
    id: randomUUID(),
    buyerId: uid,
    buyerName: String(buyer.fullName || email || "Customer"),
    businessId,
    items,
    deliveryAddress,
    subtotalCents,
    totalCents,
    provider,
  };

  await adminDb.collection("paymentSessions").doc(payment.id).create({
    ...payment,
    currency: "USD",
    status: "pending",
    createdAt: FieldValue.serverTimestamp(),
  });
  return payment;
}

async function createStripeCheckout(payment: PendingPayment, baseUrl: string): Promise<string> {
  const secretKey = requiredEnv("STRIPE_SECRET_KEY");
  if (!secretKey.startsWith("sk_test_")) {
    throw new CheckoutError("Stripe checkout is configured for test mode only.", 503);
  }

  const params = new URLSearchParams({
    mode: "payment",
    client_reference_id: payment.id,
    success_url: `${baseUrl}/checkout/complete?provider=stripe&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/checkout/cancelled?provider=stripe`,
    "metadata[orderId]": payment.id,
    "metadata[buyerId]": payment.buyerId,
  });
  payment.items.forEach((item, index) => {
    params.set(`line_items[${index}][price_data][currency]`, "usd");
    params.set(`line_items[${index}][price_data][unit_amount]`, String(Math.round(item.price * 100)));
    params.set(`line_items[${index}][price_data][product_data][name]`, item.varietyName);
    params.set(`line_items[${index}][quantity]`, String(item.quantity));
  });
  const deliveryIndex = payment.items.length;
  params.set(`line_items[${deliveryIndex}][price_data][currency]`, "usd");
  params.set(`line_items[${deliveryIndex}][price_data][unit_amount]`, "500");
  params.set(`line_items[${deliveryIndex}][price_data][product_data][name]`, "Transportation");
  params.set(`line_items[${deliveryIndex}][quantity]`, "1");

  const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": payment.id,
    },
    body: params,
  });
  const result = await response.json();
  if (!response.ok || typeof result.url !== "string" || typeof result.id !== "string") {
    throw new Error("Stripe could not create a checkout session.");
  }

  await adminDb.collection("paymentSessions").doc(payment.id).update({
    providerSessionId: result.id,
  });
  return result.url;
}

async function createSafepayCheckout(payment: PendingPayment, baseUrl: string): Promise<string> {
  const apiKey = requiredEnv("SAFEPAY_API_KEY");
  const webhookSecret = requiredEnv("SAFEPAY_WEBHOOK_SECRET");
  if (requiredEnv("SAFEPAY_ENVIRONMENT") !== "sandbox" || !webhookSecret) {
    throw new CheckoutError("Safepay checkout is configured for sandbox mode only.", 503);
  }

  const response = await fetch("https://sandbox.api.getsafepay.com/order/v1/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      amount: payment.totalCents,
      client: apiKey,
      currency: "USD",
      environment: "sandbox",
    }),
  });
  const result = await response.json();
  const token = result?.data?.token;
  if (!response.ok || typeof token !== "string") {
    throw new Error("Safepay could not create a checkout token.");
  }

  const checkoutUrl = new URL("https://sandbox.api.getsafepay.com/checkout/pay");
  checkoutUrl.search = new URLSearchParams({
    beacon: token,
    cancel_url: `${baseUrl}/checkout/cancelled?provider=safepay`,
    env: "sandbox",
    order_id: payment.id,
    redirect_url: `${baseUrl}/checkout/complete?provider=safepay&order_id=${payment.id}`,
    source: "custom",
    webhooks: "true",
  }).toString();

  await adminDb.collection("paymentSessions").doc(payment.id).update({
    providerSessionId: token,
  });
  return checkoutUrl.toString();
}

export async function handleCheckout(request: Request, provider: PaymentProvider): Promise<Response> {
  try {
    const identity = await authenticate(request);
    let body: CheckoutRequest;
    try {
      body = await request.json();
    } catch {
      throw new CheckoutError("Checkout request must contain valid JSON.", 400);
    }

    const payment = await createPendingPayment(identity.uid, identity.email, body, provider);
    try {
      const checkoutUrl =
        provider === "stripe"
          ? await createStripeCheckout(payment, getAppBaseUrl())
          : await createSafepayCheckout(payment, getAppBaseUrl());
      return Response.json({ checkoutUrl });
    } catch (error) {
      await adminDb.collection("paymentSessions").doc(payment.id).update({ status: "failed" });
      throw error;
    }
  } catch (error) {
    if (error instanceof CheckoutError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error("Failed to create payment checkout.", error);
    return Response.json({ error: "Could not start checkout. Please try again." }, { status: 502 });
  }
}

export type PaymentEventResult = {
  provider: PaymentProvider;
  eventId: string;
  orderId: string;
  status: "paid" | "expired" | "ignored";
  amountCents?: number;
  currency?: string;
  providerPaymentId?: string;
};

export async function recordPaymentEvent(event: PaymentEventResult): Promise<void> {
  const eventDocId = hashEventId(`${event.provider}:${event.eventId}`);
  const eventRef = adminDb.collection("paymentEvents").doc(eventDocId);
  const paymentRef = adminDb.collection("paymentSessions").doc(event.orderId);
  const orderRef = adminDb.collection("orders").doc(event.orderId);

  await adminDb.runTransaction(async (transaction) => {
    const eventSnapshot = await transaction.get(eventRef);
    if (eventSnapshot.exists) return;

    const paymentSnapshot = await transaction.get(paymentRef);
    if (!paymentSnapshot.exists) {
      transaction.create(eventRef, {
        provider: event.provider,
        eventId: event.eventId,
        status: "unmatched",
        receivedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    const payment = paymentSnapshot.data()!;
    if (payment.provider !== event.provider) {
      transaction.create(eventRef, {
        provider: event.provider,
        eventId: event.eventId,
        status: "provider-mismatch",
        receivedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    if (event.status === "expired") {
      if (payment.status === "pending") transaction.update(paymentRef, { status: "expired" });
      transaction.create(eventRef, {
        provider: event.provider,
        eventId: event.eventId,
        status: "expired",
        receivedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    if (event.status !== "paid") {
      transaction.create(eventRef, {
        provider: event.provider,
        eventId: event.eventId,
        status: "ignored",
        receivedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    if (
      event.currency?.toUpperCase() !== "USD" ||
      event.amountCents !== payment.totalCents
    ) {
      transaction.create(eventRef, {
        provider: event.provider,
        eventId: event.eventId,
        status: "amount-or-currency-mismatch",
        receivedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    if (payment.status === "paid") {
      transaction.create(eventRef, {
        provider: event.provider,
        eventId: event.eventId,
        status: "already-paid",
        receivedAt: FieldValue.serverTimestamp(),
      });
      return;
    }
    if (payment.status !== "pending") {
      transaction.create(eventRef, {
        provider: event.provider,
        eventId: event.eventId,
        status: "not-pending",
        receivedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    const buyerRef = adminDb.collection("users").doc(payment.buyerId);
    const buyerSnapshot = await transaction.get(buyerRef);
    if (!buyerSnapshot.exists) throw new Error("Paid checkout references a missing buyer profile.");
    const buyer = buyerSnapshot.data()!;
    const itemCount = payment.items.reduce(
      (count: number, item: PaymentItem) => count + item.quantity,
      0,
    );
    const previousItems = Number(buyer.totalItemsPurchased ?? 0);
    const newItems = previousItems + itemCount;
    const coinsEarned = Math.floor(newItems / 4) - Math.floor(previousItems / 4);
    const purchaseHistory = Array.isArray(buyer.purchaseHistory) ? buyer.purchaseHistory : [];

    transaction.create(orderRef, {
      id: event.orderId,
      buyerId: payment.buyerId,
      buyerName: payment.buyerName,
      businessId: payment.businessId,
      items: payment.items,
      deliveryAddress: payment.deliveryAddress,
      totalCost: payment.totalCents / 100,
      orderDate: FieldValue.serverTimestamp(),
      status: "Pending",
      paymentStatus: "paid",
      paymentProvider: event.provider,
      providerPaymentId: event.providerPaymentId ?? null,
      pickupCode: randomBytes(10).toString("hex").toUpperCase(),
    });

    const buyerUpdates: Record<string, FieldValue> = {
      purchaseHistory: FieldValue.arrayUnion(event.orderId),
      totalItemsPurchased: FieldValue.increment(itemCount),
    };
    if (purchaseHistory.length === 0) buyerUpdates.balance = FieldValue.increment(5);
    if (coinsEarned > 0) buyerUpdates.ghostCoins = FieldValue.increment(coinsEarned);
    transaction.update(buyerRef, buyerUpdates);
    transaction.update(paymentRef, {
      status: "paid",
      providerPaymentId: event.providerPaymentId ?? null,
      paidAt: FieldValue.serverTimestamp(),
    });
    transaction.create(eventRef, {
      provider: event.provider,
      eventId: event.eventId,
      orderId: event.orderId,
      status: "processed",
      receivedAt: FieldValue.serverTimestamp(),
    });
  });
}

function hashEventId(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
