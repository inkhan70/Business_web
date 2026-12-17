import { createHmac } from "crypto";
import {
  verifySafepayWebhook,
  verifyStripeWebhook,
} from "@/lib/payments/signatures";

describe("payment webhook signature verification", () => {
  it("verifies the Safepay signature over the signed data object", () => {
    const secret = "safepay-test-secret";
    const data = { type: "payment:created", notification: { state: "PAID" } };
    const rawBody = JSON.stringify({ data });
    const signature = createHmac("sha512", secret)
      .update(JSON.stringify(data))
      .digest("hex");

    expect(verifySafepayWebhook(rawBody, signature, secret)).toBe(true);
    expect(verifySafepayWebhook(rawBody, "00", secret)).toBe(false);
  });

  it("verifies Stripe signatures against the exact raw payload and rejects stale signatures", () => {
    const secret = "stripe-test-secret";
    const rawBody = JSON.stringify({ id: "evt_test", type: "checkout.session.completed" });
    const timestamp = 1_700_000_000;
    const signature = createHmac("sha256", secret)
      .update(`${timestamp}.${rawBody}`)
      .digest("hex");
    const header = `t=${timestamp},v1=${signature}`;

    expect(verifyStripeWebhook(rawBody, header, secret, timestamp)).toBe(true);
    expect(verifyStripeWebhook(`${rawBody} `, header, secret, timestamp)).toBe(false);
    expect(verifyStripeWebhook(rawBody, header, secret, timestamp + 301)).toBe(false);
  });
});
