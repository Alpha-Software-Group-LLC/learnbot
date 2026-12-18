# Purchase mode flag and funnel analytics

## Choose checkout or waitlist (no code change)

Set `LEARNBOT_PURCHASE_MODE` in Vercel → Project → Settings → Environment Variables,
then redeploy.

| Value | Paywall ("Upgrade $5") | Token shop |
|---|---|---|
| `checkout` (default; unset or any unknown value) | Stripe Payment Link, as on learnbot.us today | token packs open Stripe |
| `waitlist` | launch waitlist form (`/api/waitlist`), "No payment today" | packs hidden, waitlist note |

The pages read the mode from `GET /api/public-config` (cached for 60 s). If that request fails,
the page uses **checkout**. `startCheckout()` also refuses to open Stripe unless the mode is
`checkout`.

## Funnel events

| Event | Raised by | When |
|---|---|---|
| `visit` | browser, `site.js` | every page load on `/`, `/study/`, `/account` (`path` only, no query string) |
| `sign_up` | browser, account page | right after the Firebase account and user doc are created |
| `checkout_started` | browser, account page | after the login check, before the Stripe popup or redirect opens. Props: `purchase_type`, `pack` |
| `waitlist_joined` | browser, account page | waitlist mode only, after `/api/waitlist` confirms the save |
| `paid` | **server only**, `api/webhook.js` | after Stripe's signature is verified, the session is `payment_status: paid`, **and** fulfilment (isPro or tokens, plus the `payments` doc) succeeded. Props: `purchase_type`, `amount_total`, `currency`, `tokens`, `source: stripe_webhook` |

The browser never reports `paid`, and `/api/verify-payment` sends nothing. The `paid` event uses a
deterministic `uuid` derived from the Stripe session id, so a redelivered webhook is
de-duplicated by PostHog. A PostHog failure or timeout (2.5 s) never changes the webhook
response, so it can't trigger Stripe retries.

Signed-in users are identified by their Firebase uid, which is also the `distinct_id` of the
server `paid` event, so the funnel joins up. Email addresses are never sent to PostHog.

## Off by default, and consent

- **No key, nothing happens.** With `POSTHOG_PROJECT_KEY` empty, `site.js` loads no PostHog
  script, shows no banner and drops every event. `captureServerEvent` makes no request.
- **With a key**, PostHog is not loaded and nothing is sent until the visitor clicks
  **Allow analytics** on a small banner. Events raised before the choice wait in memory (max 25):
  they are sent if the visitor allows and dropped if they decline.
- **Global Privacy Control** or **Do Not Track** counts as a decline, and no banner is shown.
- The choice is stored in `localStorage` (`learnbot_analytics_consent`). For signed-in users
  it is also saved on `users/{uid}.analyticsConsent` (`granted`/`denied`). The webhook sends
  `paid` **only if that field is `granted`**, so purchases by users who declined, or never
  chose, are not reported.
- PostHog runs with autocapture, pageview capture, session recording, surveys and feature
  flags off. URLs are stripped of query strings before sending.
- The Privacy page has a "Product analytics" section and a "Change my analytics choice" button.

## Founder setup

1. In PostHog, copy the **Project API key** (`phc_…`), not a personal key.
2. In Vercel, set `POSTHOG_PROJECT_KEY` (and `POSTHOG_HOST` if the project is in the EU) for
   Production, then redeploy.
3. Optionally set `LEARNBOT_PURCHASE_MODE=waitlist`. Leave it unset to keep checkout.
4. In PostHog, build a funnel: `visit` → `sign_up` → `checkout_started` → `paid`.
