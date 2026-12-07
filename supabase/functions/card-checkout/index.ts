// POST { amount: 200, contact: "0712345678" | "fan@example.com", name?: "Sam" }
// → creates a Pesapal order and returns { ok, redirectUrl, orderTrackingId }.
// The page sends the fan to redirectUrl (Pesapal's secure checkout: Visa, Mastercard, M-Pesa...).
// Card numbers never touch our page or our functions.

import { corsHeaders, json } from "../_shared/mpesa.ts";
import { ipnId, pesapalConfigured, pesapalFetch } from "../_shared/pesapal.ts";

const MIN = Number(Deno.env.get("MIN_AMOUNT") ?? 10);
const MAX = Number(Deno.env.get("MAX_AMOUNT") ?? 10000);
const PAGE_URL = Deno.env.get("PAGE_URL") ?? "https://buyangiecupcake.online/";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Use POST" }, 405);

  try {
    if (!pesapalConfigured()) {
      return json({ ok: false, error: "Card payments aren't switched on yet. Please use M-Pesa for now." }, 503);
    }

    const { amount, contact, name } = await req.json();
    const amt = Math.round(Number(amount));
    if (!Number.isFinite(amt) || amt < MIN || amt > MAX) {
      return json({ ok: false, error: `Amount must be between KSh ${MIN} and KSh ${MAX}` }, 400);
    }

    const c = String(contact ?? "").trim();
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c);
    const phoneDigits = c.replace(/[^\d+]/g, "");
    if (!isEmail && phoneDigits.replace(/\D/g, "").length < 9) {
      return json({ ok: false, error: "Enter your phone number or email so Pesapal can send your receipt." }, 400);
    }

    const ipnUrl = Deno.env.get("PESAPAL_IPN_URL") ?? `${Deno.env.get("SUPABASE_URL")}/functions/v1/card-ipn`;
    const notificationId = await ipnId(ipnUrl);
    const reference = `angie-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const order = await pesapalFetch("/api/Transactions/SubmitOrderRequest", {
      method: "POST",
      body: JSON.stringify({
        id: reference,
        currency: "KES",
        amount: amt,
        description: "A treat for angie",
        callback_url: PAGE_URL,
        cancellation_url: PAGE_URL,
        notification_id: notificationId,
        billing_address: {
          email_address: isEmail ? c : "",
          phone_number: isEmail ? "" : phoneDigits,
          country_code: "KE",
          first_name: String(name ?? "").slice(0, 50),
        },
      }),
    });

    if (!order.redirect_url) throw new Error(order.message ?? "Pesapal did not return a checkout link");
    return json({ ok: true, redirectUrl: order.redirect_url, orderTrackingId: order.order_tracking_id });
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: "Couldn't open card checkout. Please try again." }, 500);
  }
});
