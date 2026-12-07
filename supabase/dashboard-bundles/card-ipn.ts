// ---- pesapal.ts (inlined) ----
// Pesapal API 3.0 helpers (cards + M-Pesa via Pesapal's hosted checkout).
// Secrets live in Supabase only: PESAPAL_CONSUMER_KEY, PESAPAL_CONSUMER_SECRET.

const PESAPAL_ENV = (Deno.env.get("PESAPAL_ENV") ?? "sandbox").toLowerCase();
const PESAPAL_BASE = PESAPAL_ENV === "production"
  ? "https://pay.pesapal.com/v3"
  : "https://cybqa.pesapal.com/pesapalv3";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };

function pesapalConfigured(): boolean {
  return !!(Deno.env.get("PESAPAL_CONSUMER_KEY") && Deno.env.get("PESAPAL_CONSUMER_SECRET"));
}

// Tokens last about 5 minutes; reuse while this function instance is warm.
let cached: { token: string; expires: number } | null = null;

async function pesapalToken(): Promise<string> {
  if (cached && Date.now() < cached.expires) return cached.token;
  const res = await fetch(`${PESAPAL_BASE}/api/Auth/RequestToken`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      consumer_key: Deno.env.get("PESAPAL_CONSUMER_KEY"),
      consumer_secret: Deno.env.get("PESAPAL_CONSUMER_SECRET"),
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.token) {
    throw new Error(`Pesapal auth failed: ${data?.error?.message ?? data?.message ?? res.status}`);
  }
  cached = { token: data.token, expires: Date.now() + 4 * 60 * 1000 };
  return data.token;
}

async function pesapalFetch(path: string, init: RequestInit = {}) {
  const token = await pesapalToken();
  const res = await fetch(`${PESAPAL_BASE}${path}`, {
    ...init,
    headers: { ...JSON_HEADERS, Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || (data?.error && (data.error.message || data.error.code))) {
    throw new Error(data?.error?.message ?? data?.message ?? `Pesapal error ${res.status}`);
  }
  return data;
}

// The IPN id ties orders to our notification URL. Use PESAPAL_IPN_ID if set,
// otherwise find our URL in Pesapal's list, or register it once.
let cachedIpnId: string | null = null;

async function ipnId(ipnUrl: string): Promise<string> {
  const fromEnv = Deno.env.get("PESAPAL_IPN_ID");
  if (fromEnv) return fromEnv;
  if (cachedIpnId) return cachedIpnId;

  const list = await pesapalFetch("/api/URLSetup/GetIpnList", { method: "GET" });
  const found = Array.isArray(list) ? list.find((x: { url?: string }) => x.url === ipnUrl) : null;
  if (found?.ipn_id) return (cachedIpnId = found.ipn_id);

  const reg = await pesapalFetch("/api/URLSetup/RegisterIPN", {
    method: "POST",
    body: JSON.stringify({ url: ipnUrl, ipn_notification_type: "GET" }),
  });
  if (!reg.ipn_id) throw new Error("Could not register Pesapal IPN URL");
  return (cachedIpnId = reg.ipn_id);
}

type PesapalStatus = {
  state: "paid" | "pending" | "failed" | "reversed";
  amount?: number;
  currency?: string;
  method?: string;
  confirmation?: string;
  account?: string;
  reference?: string;
  description?: string;
};

// status_code: 0 INVALID (not paid / still pending), 1 COMPLETED, 2 FAILED, 3 REVERSED
async function transactionStatus(orderTrackingId: string): Promise<PesapalStatus> {
  const d = await pesapalFetch(
    `/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(orderTrackingId)}`,
    { method: "GET" },
  );
  const code = Number(d.status_code);
  const state = code === 1 ? "paid" : code === 2 ? "failed" : code === 3 ? "reversed" : "pending";
  return {
    state,
    amount: d.amount,
    currency: d.currency,
    method: d.payment_method,
    confirmation: d.confirmation_code,
    account: d.payment_account,
    reference: d.merchant_reference,
    description: d.description ?? d.payment_status_description,
  };
}

// ---- email.ts (inlined) ----
// Payment alert emails via Resend (https://resend.com). Needs RESEND_API_KEY.

const NOTIFY_EMAIL = Deno.env.get("NOTIFY_EMAIL") ?? "kjayson2015@gmail.com";
const EMAIL_FROM = Deno.env.get("EMAIL_FROM") ?? "angie's treats <onboarding@resend.dev>";

async function sendPaymentEmail(p: {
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

function nairobiNow(): string {
  return new Date().toLocaleString("en-KE", { timeZone: "Africa/Nairobi" }) + " EAT";
}

// ---- function ----
// Pesapal calls this (IPN) when a payment's status changes:
//   GET ?OrderTrackingId=...&OrderMerchantReference=...&OrderNotificationType=IPNCHANGE
// We never trust the call itself: we ask Pesapal for the real status, and email only when COMPLETED.
// Deploy with --no-verify-jwt so Pesapal can reach it.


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
