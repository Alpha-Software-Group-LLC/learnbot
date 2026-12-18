// Public, non-secret runtime settings for the static pages.
//
// LEARNBOT_PURCHASE_MODE  "checkout" (default) or "waitlist".
//   checkout: the Premium paywall and token shop open Stripe checkout.
//   waitlist: they show the launch waitlist form instead; no payment is taken.
//   Anything else, or unset, falls back to "checkout" (what learnbot.us runs today).
//
// POSTHOG_PROJECT_KEY  PostHog *project* API key (public by design; it can only
//   send events, not read them). Empty = analytics fully off.
// POSTHOG_HOST  PostHog ingestion host. Defaults to https://us.i.posthog.com.
//
// Founders switch these in Vercel → Project → Settings → Environment Variables
// and redeploy; no code change needed.

export const PURCHASE_MODES = Object.freeze(['checkout', 'waitlist']);
export const DEFAULT_PURCHASE_MODE = 'checkout';
export const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';

export function resolvePurchaseMode(value) {
  const mode = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return PURCHASE_MODES.includes(mode) ? mode : DEFAULT_PURCHASE_MODE;
}

export function resolvePosthogHost(value) {
  if (typeof value !== 'string' || !value.trim()) return DEFAULT_POSTHOG_HOST;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password) return DEFAULT_POSTHOG_HOST;
    return url.origin;
  } catch {
    return DEFAULT_POSTHOG_HOST;
  }
}

export function resolvePosthogKey(value) {
  if (typeof value !== 'string') return '';
  const key = value.trim();
  // PostHog project keys look like "phc_..."; refuse anything that could be a
  // personal (read/write) API key so it can never be shipped to browsers.
  return /^phc_[A-Za-z0-9_-]{10,200}$/.test(key) ? key : '';
}

export function publicConfig(env = {}) {
  const key = resolvePosthogKey(env.POSTHOG_PROJECT_KEY);
  return {
    purchaseMode: resolvePurchaseMode(env.LEARNBOT_PURCHASE_MODE),
    analytics: key ? { key, host: resolvePosthogHost(env.POSTHOG_HOST) } : null
  };
}

export function createHandler(env = process.env) {
  return function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return res.status(405).json({ error: 'Method not allowed' });
    }
    // Short cache so a flag flip in Vercel takes effect within a minute of redeploy.
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60');
    return res.status(200).json(publicConfig(env));
  };
}

export default function handler(req, res) {
  return createHandler(process.env)(req, res);
}
