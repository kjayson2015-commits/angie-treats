// POST { phone: "0712345678", amount: 100 }
// → sends the M-Pesa PIN prompt to that phone.
// ← { ok: true, checkoutRequestId } — use it with stk-status to see if they paid.

import {
  BASE_URL, PARTY_B, SHORTCODE, TRANSACTION_TYPE,
  corsHeaders, getAccessToken, json, normalizePhone, password, timestamp,
} from "../_shared/mpesa.ts";

const MIN = Number(Deno.env.get("MIN_AMOUNT") ?? 1);
const MAX = Number(Deno.env.get("MAX_AMOUNT") ?? 10000);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Use POST" }, 405);

  try {
    const { phone, amount, name } = await req.json();

    const msisdn = normalizePhone(phone);
    if (!msisdn) return json({ ok: false, error: "Enter a valid Safaricom number, e.g. 0712 345 678" }, 400);

    const amt = Math.round(Number(amount));
    if (!Number.isFinite(amt) || amt < MIN || amt > MAX) {
      return json({ ok: false, error: `Amount must be between KSh ${MIN} and KSh ${MAX}` }, 400);
    }

    const callbackUrl = Deno.env.get("CALLBACK_URL") ??
      `${Deno.env.get("SUPABASE_URL")}/functions/v1/stk-callback`;

    const token = await getAccessToken();
    const ts = timestamp();

    const res = await fetch(`${BASE_URL}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        BusinessShortCode: SHORTCODE,
        Password: password(ts),
        Timestamp: ts,
        TransactionType: TRANSACTION_TYPE,
        Amount: amt,
        PartyA: msisdn,
        PartyB: PARTY_B,
        PhoneNumber: msisdn,
        CallBackURL: callbackUrl,
        AccountReference: (Deno.env.get("ACCOUNT_REFERENCE") ?? "angie").slice(0, 12),
        TransactionDesc: String(name ? `Treat from ${name}` : "Cupcake for angie").slice(0, 13),
      }),
    });

    const data = await res.json();
    if (!res.ok || data.ResponseCode !== "0") {
      console.error("STK push failed", data);
      return json({ ok: false, error: data.errorMessage ?? data.ResponseDescription ?? "M-Pesa request failed" }, 502);
    }

    return json({ ok: true, checkoutRequestId: data.CheckoutRequestID, message: data.CustomerMessage });
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: "Something went wrong. Please try again." }, 500);
  }
});
