# angie's treat page with M-Pesa push (STK)

```
index.html                      the page (host on GitHub Pages, Netlify, etc.)
supabase/functions/
  _shared/mpesa.ts              Daraja helpers (token, password, phone format)
  stk-push/                     sends the PIN prompt to the supporter's phone
  stk-status/                   the page asks this "have they paid yet?"
  stk-callback/                 Safaricom reports the result here → logs it and emails you
  _shared/pesapal.ts            Pesapal API 3.0 helpers (token, IPN, status)
  _shared/email.ts              payment alert email (Resend)
  card-checkout/                creates a Pesapal order → returns the secure checkout link
  card-status/                  the page asks "did the card payment go through?"
  card-ipn/                     Pesapal notifies us → we confirm and email you
```

The secret keys live only in Supabase, never in `index.html`.

## 1. Get the keys from Daraja

Daraja → **My Apps** → **angie cupcakes** → **Credentials** tab. Copy the
**Consumer Key** and **Consumer Secret**. Sandbox uses Safaricom's public test
shortcode **174379** and its test passkey, and the code already defaults to both.

## 2. Deploy the functions to Supabase

```bash
npm i -g supabase              # or: scoop install supabase (Windows)
supabase login
supabase init                  # run once inside this folder
supabase link --project-ref YOUR_PROJECT_REF

supabase secrets set \
  MPESA_ENV=sandbox \
  MPESA_CONSUMER_KEY=paste_key_here \
  MPESA_CONSUMER_SECRET=paste_secret_here \
  MAX_AMOUNT=5000

supabase functions deploy stk-push
supabase functions deploy stk-status
supabase functions deploy stk-callback --no-verify-jwt
```

### Email alerts (optional but recommended)

Every successful payment sends an email to **kjayson2015@gmail.com**.

1. Sign up at **resend.com** with kjayson2015@gmail.com. The free plan is enough.
2. Go to **API Keys** → **Create API key** and copy it.
3. Add it to Supabase and redeploy the callback:

```bash
supabase secrets set RESEND_API_KEY=re_paste_key_here
supabase functions deploy stk-callback --no-verify-jwt
```

To send alerts to a different address, set `NOTIFY_EMAIL`. Resend's default sender
(`onboarding@resend.dev`) can only email the address you signed up with. To email
other people, verify a domain in Resend and set `EMAIL_FROM`.

## 3. Connect the page

The functions live in the **onlinework** Supabase project (`rphvusfpolzjnhemjyup`), and
`API_BASE` in `index.html` already points there. Paste the project's **anon public** key
(Supabase → Settings → API Keys → Legacy) into `SUPABASE_ANON_KEY`. That key is public by
design and safe in a web page. Keep the `service_role` key out of the page.

In the dashboard, **Verify JWT** must be **OFF** for `stk-callback`, because Safaricom can't
send a Supabase token. Leave it on for `stk-push` and `stk-status`.

Open the page, enter your own number, tap **Send**, and approve the prompt.
Results show in Supabase → Edge Functions → **stk-callback → Logs**, and you get an email for each successful payment.

## 4. Go live (real money)

Safaricom only allows live STK push to a business **Till (Buy Goods)** or **Paybill**,
not a personal number. When Angie has one:

1. Daraja → **Go Live**, and follow the steps with the Till or Paybill.
2. Safaricom emails the production **passkey**. A production app gives new keys.
3. Update the secrets and redeploy:

```bash
supabase secrets set \
  MPESA_ENV=production \
  MPESA_CONSUMER_KEY=prod_key \
  MPESA_CONSUMER_SECRET=prod_secret \
  MPESA_SHORTCODE=store_or_paybill_number \
  MPESA_PASSKEY=passkey_from_safaricom \
  MPESA_TRANSACTION_TYPE=CustomerBuyGoodsOnline \
  MPESA_PARTY_B=till_number \
  ALLOWED_ORIGIN=https://her-site.example
```

For a **Paybill**, use `MPESA_TRANSACTION_TYPE=CustomerPayBillOnline`. You can
leave out `MPESA_PARTY_B`, which defaults to the shortcode.

## Notes

- `ALLOWED_ORIGIN` limits which website can call the functions. Set it to her real domain.
- Anyone who has the page can send a prompt to a number they type in. `MIN_AMOUNT` and
  `MAX_AMOUNT` cap the amount.
- Never commit the consumer key, secret or passkey to GitHub.


## Card payments (Pesapal)

The **💳 Pay by card** button sends fans to **Pesapal's own secure checkout**
(Visa, Mastercard, and M-Pesa through Pesapal). Card numbers never touch this page or our functions.

1. Get your **Consumer Key** and **Consumer Secret** from the Pesapal dashboard
   (sandbox keys for testing, live keys once your account is approved).
2. Add them in Supabase → Edge Functions → **Secrets**:

```
PESAPAL_CONSUMER_KEY=...
PESAPAL_CONSUMER_SECRET=...
PESAPAL_ENV=sandbox        # change to production when live
```

3. **Verify JWT** must be **OFF** for `card-ipn`, because Pesapal can't send a Supabase token.
   Leave it ON for `card-checkout` and `card-status`.

The functions register the notification (IPN) link with Pesapal by themselves the first time
someone pays. After a fan pays, Pesapal sends them back to buyangiecupcake.online, the page confirms
the payment, and `card-ipn` emails kjayson2015@gmail.com.
