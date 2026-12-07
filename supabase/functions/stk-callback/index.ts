// Safaricom calls this URL when a payment finishes (paid, cancelled or failed).
// - Logs every result (Supabase → Edge Functions → stk-callback → Logs)
// - Emails NOTIFY_EMAIL when a payment succeeds (uses Resend: https://resend.com)
// Deploy with --no-verify-jwt so Safaricom can reach it.

const NOTIFY_EMAIL = Deno.env.get("NOTIFY_EMAIL") ?? "kjayson2015@gmail.com";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
// Until you verify your own domain in Resend, keep the default sender.
const EMAIL_FROM = Deno.env.get("EMAIL_FROM") ?? "angie's treats <onboarding@resend.dev>";

type Item = { Name: string; Value?: string | number };

function eatTime(raw?: string | number): string {
  // Daraja sends TransactionDate as YYYYMMDDHHmmss (Kenyan time)
  const s = String(raw ?? "");
  if (s.length !== 14) return new Date().toLocaleString("en-KE", { timeZone: "Africa/Nairobi" });
  return `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)} ${s.slice(8, 10)}:${s.slice(10, 12)} EAT`;
}

async function sendEmail(p: { amount: number; receipt: string; phoneEnding: string; when: string }) {
  if (!RESEND_API_KEY) {
    console.warn("RESEND_API_KEY not set, skipping email");
    return;
  }
  const amount = `KSh ${Number(p.amount).toLocaleString()}`;
  const html = `
  <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;border-radius:18px;overflow:hidden;border:1px solid #eee">
    <div style="background:#ffd21f;padding:22px;text-align:center">
      <div style="font-size:40px">🧁</div>
      <h1 style="margin:6px 0 0;font-size:22px;color:#3b2f2f">New treat received!</h1>
    </div>
    <div style="padding:22px;color:#3b2f2f">
      <p style="font-size:30px;font-weight:bold;margin:0 0 14px;text-align:center">${amount}</p>
      <table style="width:100%;font-size:15px;border-collapse:collapse">
        <tr><td style="padding:6px 0;color:#7a6e6a">M-Pesa receipt</td><td style="text-align:right;font-weight:bold">${p.receipt}</td></tr>
        <tr><td style="padding:6px 0;color:#7a6e6a">From number</td><td style="text-align:right">•••${p.phoneEnding}</td></tr>
        <tr><td style="padding:6px 0;color:#7a6e6a">Time</td><td style="text-align:right">${p.when}</td></tr>
      </table>
    </div>
  </div>`;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: EMAIL_FROM,
      to: [NOTIFY_EMAIL],
      subject: `🧁 ${amount} received on angie's page`,
      html,
      text: `New treat: ${amount}\nReceipt: ${p.receipt}\nFrom: •••${p.phoneEnding}\nTime: ${p.when}`,
    }),
  });
  if (!res.ok) console.error("Email failed", res.status, await res.text());
  else console.log("Email sent to", NOTIFY_EMAIL);
}

Deno.serve(async (req) => {
  try {
    const body = await req.json();
    const cb = body?.Body?.stkCallback;
    if (cb) {
      const items: Record<string, string | number | undefined> = Object.fromEntries(
        ((cb.CallbackMetadata?.Item ?? []) as Item[]).map((i) => [i.Name, i.Value]),
      );
      const paid = cb.ResultCode === 0;
      const phoneEnding = items.PhoneNumber ? String(items.PhoneNumber).slice(-3) : "???";

      console.log(JSON.stringify({
        result: paid ? "PAID" : "NOT_PAID",
        resultCode: cb.ResultCode,
        resultDesc: cb.ResultDesc,
        checkoutRequestId: cb.CheckoutRequestID,
        amount: items.Amount,
        receipt: items.MpesaReceiptNumber,
        phoneEnding, // full phone number intentionally not logged
      }));

      if (paid) {
        await sendEmail({
          amount: Number(items.Amount ?? 0),
          receipt: String(items.MpesaReceiptNumber ?? "-"),
          phoneEnding,
          when: eatTime(items.TransactionDate),
        });
      }
    }
  } catch (err) {
    console.error("Bad callback", err);
  }
  // Always acknowledge so Safaricom doesn't retry.
  return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: "Accepted" }), {
    headers: { "Content-Type": "application/json" },
  });
});
