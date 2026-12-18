// Server-side "paid" event: only from a verified Stripe webhook, after fulfilment,
// only for users who allowed analytics, and a no-op without a PostHog key.
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');

const load = f => import(pathToFileURL(path.join(__dirname, '../api', f)).href);
const KEY = 'phc_' + 'k'.repeat(40);

function fakeDb(users = {}, { failWrites = false } = {}) {
  const docs = new Map(Object.entries(users).map(([id, v]) => ['users/' + id, { ...v }]));
  const writes = [];
  const db = {
    collection: c => ({
      doc: id => {
        const key = c + '/' + id;
        return {
          async get() { return { exists: docs.has(key), data: () => docs.get(key) }; },
          async update(v) { if (failWrites) throw new Error('down'); writes.push(['update', key, v]); docs.set(key, { ...docs.get(key), ...v }); },
          async set(v) { if (failWrites) throw new Error('down'); writes.push(['set', key, v]); docs.set(key, v); }
        };
      }
    })
  };
  return { db, docs, writes };
}

function session(over = {}) {
  return { id: 'cs_test_1', client_reference_id: 'uid-1', payment_status: 'paid', amount_total: 500, currency: 'usd', created: 1797000000, metadata: {}, customer_details: { email: 'buyer@example.org' }, ...over };
}

async function deliver({ users, event, sig = 't=1,v1=ok', captureImpl, failWrites } = {}) {
  const { createWebhookHandler } = await load('_webhook-core.js');
  const store = fakeDb(users, { failWrites });
  const captured = [];
  const handler = createWebhookHandler({
    getRawBody: async () => Buffer.from('{}'),
    constructEvent: (raw, s) => { if (s !== 't=1,v1=ok') throw new Error('bad sig'); return event; },
    db: store.db,
    capture: captureImpl || (async p => { captured.push(p); return true; }),
    log: { log() {}, error() {} }
  });
  const res = { status(n) { this.code = n; return this; }, json(v) { this.body = v; return this; } };
  await handler({ method: 'POST', headers: { 'stripe-signature': sig } }, res);
  return { res, captured, ...store };
}

const completed = s => ({ type: 'checkout.session.completed', data: { object: s } });

test('verified Pro payment by a consenting user: fulfilled, then exactly one "paid" event', async () => {
  const { res, captured, docs } = await deliver({ users: { 'uid-1': { analyticsConsent: 'granted' } }, event: completed(session()) });
  assert.equal(res.code, 200);
  assert.equal(docs.get('users/uid-1').isPro, true);
  assert.ok(docs.has('payments/cs_test_1'));
  assert.equal(captured.length, 1);
  const [p] = captured;
  assert.equal(p.event, 'paid');
  assert.equal(p.distinctId, 'uid-1');
  assert.deepEqual(p.properties, { purchase_type: 'pro', amount_total: 500, currency: 'usd', source: 'stripe_webhook' });
  assert.match(p.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(p.timestamp, new Date(1797000000 * 1000).toISOString());
  assert.doesNotMatch(JSON.stringify(p), /buyer@example\.org/, 'no email in analytics');
  // A redelivered webhook gets the same uuid, so PostHog de-duplicates it.
  const again = await deliver({ users: { 'uid-1': { analyticsConsent: 'granted' } }, event: completed(session()) });
  assert.equal(again.captured[0].uuid, p.uuid);
});

test('token pack purchase reports tokens', async () => {
  const { captured, docs } = await deliver({ users: { 'uid-1': { analyticsConsent: 'granted', learnTokens: 3 } }, event: completed(session({ metadata: { type: 'tokens', tokens: '200' } })) });
  assert.equal(docs.get('users/uid-1').learnTokens, 203);
  assert.equal(captured[0].properties.purchase_type, 'tokens');
  assert.equal(captured[0].properties.tokens, 200);
});

test('no consent (absent or denied): fulfilled, but nothing sent', async () => {
  for (const users of [{ 'uid-1': {} }, { 'uid-1': { analyticsConsent: 'denied' } }]) {
    const { res, captured, docs } = await deliver({ users, event: completed(session()) });
    assert.equal(res.code, 200);
    assert.equal(docs.get('users/uid-1').isPro, true);
    assert.equal(captured.length, 0);
  }
});

test('forged or unsigned webhooks never produce "paid"', async () => {
  const bad = await deliver({ users: { 'uid-1': { analyticsConsent: 'granted' } }, event: completed(session()), sig: 'forged' });
  assert.equal(bad.res.code, 400);
  assert.equal(bad.captured.length, 0);
  assert.equal(bad.writes.length, 0);
  const { createWebhookHandler } = await load('_webhook-core.js');
  const res = { status(n) { this.code = n; return this; }, json() { return this; } };
  await createWebhookHandler({ getRawBody: async () => '', constructEvent: () => assert.fail(), db: {}, capture: () => assert.fail(), log: console })({ method: 'POST', headers: {} }, res);
  assert.equal(res.code, 400);
});

test('unpaid sessions, other event types and failed fulfilment send nothing', async () => {
  const users = { 'uid-1': { analyticsConsent: 'granted' } };
  assert.equal((await deliver({ users, event: completed(session({ payment_status: 'unpaid' })) })).captured.length, 0);
  assert.equal((await deliver({ users, event: { type: 'payment_intent.created', data: { object: {} } } })).captured.length, 0);
  const failed = await deliver({ users, event: completed(session()), failWrites: true });
  assert.equal(failed.res.code, 500, 'Stripe retries fulfilment');
  assert.equal(failed.captured.length, 0);
});

test('an analytics outage never fails the webhook', async () => {
  const { res, docs } = await deliver({ users: { 'uid-1': { analyticsConsent: 'granted' } }, event: completed(session()), captureImpl: async () => { throw new Error('posthog down'); } });
  assert.equal(res.code, 200);
  assert.equal(docs.get('users/uid-1').isPro, true);
});

test('captureServerEvent: no key = no request; key = one POST to PostHog; errors return false', async () => {
  const { captureServerEvent } = await load('_posthog.js');
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true }; };
  assert.equal(await captureServerEvent({ env: {}, event: 'paid', distinctId: 'u', fetchImpl }), false);
  assert.equal(await captureServerEvent({ env: { POSTHOG_PROJECT_KEY: 'phx_personal_key_000000' }, event: 'paid', distinctId: 'u', fetchImpl }), false);
  assert.equal(calls.length, 0);
  assert.equal(await captureServerEvent({ env: { POSTHOG_PROJECT_KEY: KEY }, event: 'paid', distinctId: 'uid-1', properties: { a: 1 }, uuid: 'id', fetchImpl }), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://us.i.posthog.com/i/v0/e/');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.api_key, KEY);
  assert.equal(sent.event, 'paid');
  assert.equal(sent.distinct_id, 'uid-1');
  assert.equal(sent.uuid, 'id');
  assert.equal(await captureServerEvent({ env: { POSTHOG_PROJECT_KEY: KEY }, event: 'paid', distinctId: 'u', fetchImpl: async () => { throw new Error('x'); } }), false);
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  assert.equal(await captureServerEvent({ env: { POSTHOG_PROJECT_KEY: KEY }, event: 'paid', distinctId: 'u', fetchImpl: hang, timeoutMs: 20 }), false);
});

test('verify-payment (client-triggered) does not emit analytics', () => {
  const src = require('node:fs').readFileSync(path.join(__dirname, '../api/verify-payment.js'), 'utf8');
  assert.doesNotMatch(src, /posthog|captureServerEvent/i);
});
