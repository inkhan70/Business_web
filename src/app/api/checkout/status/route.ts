import { adminAuth, adminDb } from "@/lib/firebase-admin";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return Response.json({ error: "Authentication required." }, { status: 401 });

  let uid: string;
  try {
    uid = (await adminAuth.verifyIdToken(token)).uid;
  } catch {
    return Response.json({ error: "Authentication required." }, { status: 401 });
  }

  const params = new URL(request.url).searchParams;
  const orderId = params.get("order_id");
  const checkoutSessionId = params.get("session_id");
  if ((!orderId && !checkoutSessionId) || (orderId && checkoutSessionId)) {
    return Response.json({ error: "A checkout reference is required." }, { status: 400 });
  }

  const paymentSnapshot = orderId
    ? await adminDb.collection("paymentSessions").doc(orderId).get()
    : (
        await adminDb
          .collection("paymentSessions")
          .where("providerSessionId", "==", checkoutSessionId)
          .limit(1)
          .get()
      ).docs[0];

  if (!paymentSnapshot?.exists || paymentSnapshot.data()?.buyerId !== uid) {
    return Response.json({ error: "Checkout session not found." }, { status: 404 });
  }
  const status = paymentSnapshot.data()?.status;
  return Response.json({ status }, { status: status === "pending" ? 202 : 200 });
}
