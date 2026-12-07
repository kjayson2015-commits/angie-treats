// POST { checkoutRequestId }
// ← { ok: true, state: "pending" | "paid" | "cancelled" | "failed", message }
// The page polls this every few seconds after sending the prompt.

import { BASE_URL, SHORTCODE, corsHeaders, getAccessToken, json, password, timestamp } from "../_shared/mpesa.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Use POST" }, 405);

  try {
    const { checkoutRequestId } = await req.json();
    if (!checkoutRequestId) return json({ ok: false, error: "Missing checkoutRequestId" }, 400);

    const token = await getAccessToken();
    const ts = timestamp();
    const res = await fetch(`${BASE_URL}/mpesa/stkpushquery/v1/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        BusinessShortCode: SHORTCODE,
        Password: password(ts),
        Timestamp: ts,
        CheckoutRequestID: checkoutRequestId,
      }),
    });
    const data = await res.json();

    // While the customer hasn't answered yet, Daraja returns an error like
    // "The transaction is being processed".
    if (data.errorCode || data.ResultCode === undefined) {
      return json({ ok: true, state: "pending", message: data.errorMessage ?? "Waiting for PIN…" });
    }

    const code = String(data.ResultCode);
    const state = code === "0" ? "paid" : code === "1032" ? "cancelled" : "failed";
    return json({ ok: true, state, message: data.ResultDesc });
  } catch (err) {
    console.error(err);
    return json({ ok: true, state: "pending", message: "Checking…" });
  }
});
