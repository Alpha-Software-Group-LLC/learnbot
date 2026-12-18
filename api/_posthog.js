// Server-side PostHog capture. Files in /api that start with "_" are not
// deployed as endpoints by Vercel; this is a helper for api/webhook.js.
//
// Does nothing (and makes no network request) unless POSTHOG_PROJECT_KEY is set.
// Never throws: analytics must not break payment fulfilment.

import { createHash } from 'node:crypto';
import { resolvePosthogHost, resolvePosthogKey } from './public-config.js';

// Deterministic UUID (v4 layout) from a stable id, so a re-delivered Stripe
// webhook produces the same PostHog event uuid and is de-duplicated.
export function stableUuid(seed) {
  const h = createHash('sha256').update(String(seed)).digest('hex').slice(0, 32).split('');
  h[12] = '4';
  h[16] = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

export async function captureServerEvent({
  env = process.env,
  event,
  distinctId,
  properties = {},
  uuid,
  timestamp,
  fetchImpl = globalThis.fetch,
  timeoutMs = 2500
}) {
  const key = resolvePosthogKey(env.POSTHOG_PROJECT_KEY);
  if (!key || !event || !distinctId || typeof fetchImpl !== 'function') return false;
  const host = resolvePosthogHost(env.POSTHOG_HOST);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${host}/i/v0/e/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: key,
        event,
        distinct_id: String(distinctId),
        properties: { ...properties, $lib: 'learnbot-server' },
        ...(uuid ? { uuid } : {}),
        ...(timestamp ? { timestamp } : {})
      }),
      signal: controller.signal
    });
    return Boolean(response && response.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
