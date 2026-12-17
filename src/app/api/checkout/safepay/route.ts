import { handleCheckout } from "@/lib/payments/checkout";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleCheckout(request, "safepay");
}
