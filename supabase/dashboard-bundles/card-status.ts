// ---- mpesa.ts (inlined) ----
// Shared M-Pesa (Daraja) helpers for the Supabase Edge Functions.
// All secrets come from environment variables — never put them in the web page.

const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const ENV = (Deno.env.get("MPESA_ENV") ?? "sandbox").toLowerCase();
const BASE_URL = ENV === "production"
  ? "https://api.safaricom.co.ke"
  : "https://sandbox.safaricom.co.ke";

// Sandbox defaults are Safaricom's public test values (Daraja → Test Credentials).
const SHORTCODE = Deno.env.get("MPESA_SHORTCODE") ?? (ENV === "sandbox" ? "174379" : "");
const PASSKEY = Deno.env.get("MPESA_PASSKEY") ??
  (ENV === "sandbox" ? "bfb279f9aa9bdbcf158e97dd71a467cd2e0c893059b10f78e6b72ada1ed2c919" : "");
// "CustomerPayBillOnline" for a Paybill, "CustomerBuyGoodsOnline" for a Till.
const TRANSACTION_TYPE = Deno.env.get("MPESA_TRANSACTION_TYPE") ?? "CustomerPayBillOnline";
// For a Till, PartyB is the till number while BusinessShortCode is the store number.
const PARTY_B = Deno.env.get("MPESA_PARTY_B") ?? SHORTCODE;

async function getAccessToken(): Promise<string> {
  const key = Deno.env.get("MPESA_CONSUMER_KEY");
  const secret = Deno.env.get("MPESA_CONSUMER_SECRET");
  if (!key || !secret) throw new Error("MPESA_CONSUMER_KEY / MPESA_CONSUMER_SECRET are not set");

  const res = await fetch(`${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: "Basic " + btoa(`${key}:${secret}`) },
  });
  if (!res.ok) throw new Error(`Token request failed (${res.status})`);
  const data = await res.json();
  return data.access_token;
}

// Daraja wants YYYYMMDDHHmmss in Kenyan time (EAT, UTC+3).
function timestamp(): string {
  const d = new Date(Date.now() + 3 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}` +
    `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

function password(ts: string): string {
  return btoa(`${SHORTCODE}${PASSKEY}${ts}`);
}

// 0712345678 / 712345678 / +254712345678 / 0112345678 → 254712345678
function normalizePhone(raw: string): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  let n = digits;
  if (n.startsWith("254")) n = n.slice(3);
  else if (n.startsWith("0")) n = n.slice(1);
  if (!/^(7|1)\d{8}$/.test(n)) return null;
  return "254" + n;
}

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

// ---- function ----
// POST { orderTrackingId }
// ← { ok, state: "paid" | "pending" | "failed" | "reversed", amount, method }
// The page calls this after Pesapal sends the fan back to buyangiecupcake.online.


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
