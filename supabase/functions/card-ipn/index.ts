// Pesapal calls this (IPN) when a payment's status changes:
//   GET ?OrderTrackingId=...&OrderMerchantReference=...&OrderNotificationType=IPNCHANGE
// We never trust the call itself: we ask Pesapal for the real status, and email only when COMPLETED.
// Deploy with --no-verify-jwt so Pesapal can reach it.

import { pesapalConfigured, transactionStatus } from "../_shared/pesapal.ts";
import { nairobiNow, sendPaymentEmail } from "../_shared/email.ts";

// Pesapal can send the same IPN more than once; skip repeats while this instance is warm.
const alreadyEmailed = new Set<string>();

Deno.serve(async (req) => {
  const url = new URL(req.url);
  let params: Record<string, string> = Object.fromEntries(url.searchParams);
  if (req.method === "POST") {
    try {
      params = { ...params, ...(await req.json()) };
    } catch { /* body may be empty */ }
  }
  const trackingId = params.OrderTrackingId ?? params.orderTrackingId ?? "";
  const reference = params.OrderMerchantReference ?? params.orderMerchantReference ?? "";
  const type = params.OrderNotificationType ?? params.orderNotificationType ?? "IPNCHANGE";

  let status = 200;
  try {
    if (trackingId && pesapalConfigured()) {
      const s = await transactionStatus(trackingId);
      console.log(JSON.stringify({ ipn: type, trackingId, reference, state: s.state, amount: s.amount, method: s.method }));

      if (s.state === "paid" && !alreadyEmailed.has(trackingId)) {
        alreadyEmailed.add(trackingId);
        await sendPaymentEmail({
          amount: s.amount ?? 0,
          currency: s.currency === "KES" ? "KSh" : s.currency,
          method: s.method ?? "Pesapal",
          receipt: s.confirmation ?? trackingId,
          from: s.account ?? "-", // Pesapal already masks this
          when: nairobiNow(),
        });
      }
    }
  } catch (err) {
    console.error("IPN handling failed", err);
    status = 500;
  }

  // Pesapal expects this acknowledgement.
  return new Response(JSON.stringify({
    orderNotificationType: type,
    orderTrackingId: trackingId,
    orderMerchantReference: reference,
    status,
  }), { headers: { "Content-Type": "application/json" } });
});
