// POST { orderTrackingId }
// ← { ok, state: "paid" | "pending" | "failed" | "reversed", amount, method }
// The page calls this after Pesapal sends the fan back to buyangiecupcake.online.

import { corsHeaders, json } from "../_shared/mpesa.ts";
import { pesapalConfigured, transactionStatus } from "../_shared/pesapal.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Use POST" }, 405);

  try {
    if (!pesapalConfigured()) return json({ ok: false, error: "Card payments aren't switched on yet." }, 503);
    const { orderTrackingId } = await req.json();
    if (!orderTrackingId) return json({ ok: false, error: "Missing orderTrackingId" }, 400);

    const s = await transactionStatus(String(orderTrackingId));
    return json({ ok: true, state: s.state, amount: s.amount, currency: s.currency, method: s.method });
  } catch (err) {
    console.error(err);
    return json({ ok: true, state: "pending" });
  }
});
