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
    const desc = String(data.ResultDesc ?? "");

    // 4999 = "The transaction is still under processing" (PIN prompt still open)
    if (code === "4999" || /processing/i.test(desc)) {
      return json({ ok: true, state: "pending", message: "Waiting for PIN…" });
    }
    if (code === "0") return json({ ok: true, state: "paid", message: desc });
    if (code === "1032") return json({ ok: true, state: "cancelled", message: "You cancelled the prompt." });

    const friendly: Record<string, string> = {
      "1037": "No response from the phone (it may be off or the prompt timed out).",
      "1019": "The prompt expired before it was approved.",
      "2001": "Wrong M-Pesa PIN entered.",
      "1": "Not enough M-Pesa balance.",
      "1001": "Another M-Pesa transaction is in progress on this phone. Wait a moment.",
      "1025": "M-Pesa couldn't send the prompt. Please try again.",
      "9999": "M-Pesa couldn't send the prompt. Please try again.",
    };
    return json({ ok: true, state: "failed", message: friendly[code] ?? desc ?? "Payment didn't go through." });
  } catch (err) {
    console.error(err);
    return json({ ok: true, state: "pending", message: "Checking…" });
  }
});
