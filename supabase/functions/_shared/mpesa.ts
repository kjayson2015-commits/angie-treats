// Shared M-Pesa (Daraja) helpers for the Supabase Edge Functions.
// All secrets come from environment variables — never put them in the web page.

export const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const ENV = (Deno.env.get("MPESA_ENV") ?? "sandbox").toLowerCase();
export const BASE_URL = ENV === "production"
  ? "https://api.safaricom.co.ke"
  : "https://sandbox.safaricom.co.ke";

// Sandbox defaults are Safaricom's public test values (Daraja → Test Credentials).
export const SHORTCODE = Deno.env.get("MPESA_SHORTCODE") ?? (ENV === "sandbox" ? "174379" : "");
export const PASSKEY = Deno.env.get("MPESA_PASSKEY") ??
  (ENV === "sandbox" ? "bfb279f9aa9bdbcf158e97dd71a467cd2e0c893059b10f78e6b72ada1ed2c919" : "");
// "CustomerPayBillOnline" for a Paybill, "CustomerBuyGoodsOnline" for a Till.
export const TRANSACTION_TYPE = Deno.env.get("MPESA_TRANSACTION_TYPE") ?? "CustomerPayBillOnline";
// For a Till, PartyB is the till number while BusinessShortCode is the store number.
export const PARTY_B = Deno.env.get("MPESA_PARTY_B") ?? SHORTCODE;

export async function getAccessToken(): Promise<string> {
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
export function timestamp(): string {
  const d = new Date(Date.now() + 3 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}` +
    `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

export function password(ts: string): string {
  return btoa(`${SHORTCODE}${PASSKEY}${ts}`);
}

// 0712345678 / 712345678 / +254712345678 / 0112345678 → 254712345678
export function normalizePhone(raw: string): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  let n = digits;
  if (n.startsWith("254")) n = n.slice(3);
  else if (n.startsWith("0")) n = n.slice(1);
  if (!/^(7|1)\d{8}$/.test(n)) return null;
  return "254" + n;
}
