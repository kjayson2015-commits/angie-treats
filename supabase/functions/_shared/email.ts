// Payment alert emails via Resend (https://resend.com). Needs RESEND_API_KEY.

const NOTIFY_EMAIL = Deno.env.get("NOTIFY_EMAIL") ?? "kjayson2015@gmail.com";
const EMAIL_FROM = Deno.env.get("EMAIL_FROM") ?? "angie's treats <onboarding@resend.dev>";

export async function sendPaymentEmail(p: {
  amount: number | string;
  currency?: string;
  method: string; // "M-Pesa", "CARD", ...
  receipt: string;
  from: string; // masked phone or card, never the full number
  when: string;
}) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) {
    console.warn("RESEND_API_KEY not set, skipping email");
    return;
  }
  const amount = `${p.currency ?? "KSh"} ${Number(p.amount).toLocaleString()}`;
  const row = (label: string, value: string) =>
    `<tr><td style="padding:6px 0;color:#7a6e6a">${label}</td><td style="text-align:right;font-weight:bold">${value}</td></tr>`;
  const html = `
  <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;border-radius:18px;overflow:hidden;border:1px solid #eee">
    <div style="background:#ffd21f;padding:22px;text-align:center">
      <div style="font-size:40px">🧁</div>
      <h1 style="margin:6px 0 0;font-size:22px;color:#3b2f2f">New treat received!</h1>
    </div>
    <div style="padding:22px;color:#3b2f2f">
      <p style="font-size:30px;font-weight:bold;margin:0 0 14px;text-align:center">${amount}</p>
      <table style="width:100%;font-size:15px;border-collapse:collapse">
        ${row("Paid with", p.method)}
        ${row("Receipt", p.receipt)}
        ${row("From", p.from)}
        ${row("Time", p.when)}
      </table>
    </div>
  </div>`;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: EMAIL_FROM,
      to: [NOTIFY_EMAIL],
      subject: `🧁 ${amount} received on angie's page (${p.method})`,
      html,
      text: `New treat: ${amount}\nPaid with: ${p.method}\nReceipt: ${p.receipt}\nFrom: ${p.from}\nTime: ${p.when}`,
    }),
  });
  if (!res.ok) console.error("Email failed", res.status, await res.text());
  else console.log("Email sent to", NOTIFY_EMAIL);
}

export function nairobiNow(): string {
  return new Date().toLocaleString("en-KE", { timeZone: "Africa/Nairobi" }) + " EAT";
}
