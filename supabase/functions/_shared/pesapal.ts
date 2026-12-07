// Pesapal API 3.0 helpers (cards + M-Pesa via Pesapal's hosted checkout).
// Secrets live in Supabase only: PESAPAL_CONSUMER_KEY, PESAPAL_CONSUMER_SECRET.

const PESAPAL_ENV = (Deno.env.get("PESAPAL_ENV") ?? "sandbox").toLowerCase();
export const PESAPAL_BASE = PESAPAL_ENV === "production"
  ? "https://pay.pesapal.com/v3"
  : "https://cybqa.pesapal.com/pesapalv3";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };

export function pesapalConfigured(): boolean {
  return !!(Deno.env.get("PESAPAL_CONSUMER_KEY") && Deno.env.get("PESAPAL_CONSUMER_SECRET"));
}

// Tokens last about 5 minutes; reuse while this function instance is warm.
let cached: { token: string; expires: number } | null = null;

export async function pesapalToken(): Promise<string> {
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

export async function pesapalFetch(path: string, init: RequestInit = {}) {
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

export async function ipnId(ipnUrl: string): Promise<string> {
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

export type PesapalStatus = {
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
export async function transactionStatus(orderTrackingId: string): Promise<PesapalStatus> {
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
