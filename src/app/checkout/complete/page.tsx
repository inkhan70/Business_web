"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useCart } from "@/contexts/CartContext";

type CheckoutStatus = "checking" | "paid" | "pending" | "expired" | "error";

export default function CheckoutCompletePage() {
  const { user, loading } = useAuth();
  const { clearCart } = useCart();
  const [status, setStatus] = useState<CheckoutStatus>("checking");

  useEffect(() => {
    if (loading) return;
    if (!user) {
      setStatus("error");
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const orderId = params.get("order_id");
    const sessionId = params.get("session_id");
    if ((!orderId && !sessionId) || (orderId && sessionId)) {
      setStatus("error");
      return;
    }

    let active = true;
    const checkStatus = async () => {
      let hadError = false;
      for (let attempt = 0; attempt < 15 && active; attempt += 1) {
        try {
          const idToken = await user.getIdToken();
          const query = orderId
            ? `order_id=${encodeURIComponent(orderId)}`
            : `session_id=${encodeURIComponent(sessionId!)}`;
          const response = await fetch(`/api/checkout/status?${query}`, {
            headers: { Authorization: `Bearer ${idToken}` },
          });
          if (!response.ok && response.status !== 202) {
            throw new Error("Could not verify the payment status.");
          }
          const result = await response.json();
          hadError = false;
          if (result.status === "paid") {
            if (active) {
              clearCart();
              setStatus("paid");
            }
            return;
          }
          if (result.status === "expired" || result.status === "failed") {
            if (active) setStatus("expired");
            return;
          }
        } catch {
          hadError = true;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      if (active) setStatus(hadError ? "error" : "pending");
    };

    void checkStatus();
    return () => {
      active = false;
    };
  }, [clearCart, loading, user]);

  const message = {
    checking: "Verifying your payment…",
    paid: "Payment confirmed. Your order is now in your dashboard.",
    pending: "Payment is still being confirmed. Your order will appear after the provider webhook is received.",
    expired: "This checkout did not complete. Your cart is unchanged.",
    error: "We could not verify this checkout. Your cart is unchanged; check your orders before trying again.",
  }[status];

  return (
    <main className="container mx-auto max-w-2xl px-4 py-16 text-center">
      <h1 className="mb-4 text-3xl font-bold">Checkout status</h1>
      <p className="text-muted-foreground">{message}</p>
    </main>
  );
}
