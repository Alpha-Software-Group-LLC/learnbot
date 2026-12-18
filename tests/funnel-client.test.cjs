// Browser funnel runtime (site.js): no-op without a key, nothing sent before consent.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createSite, CONSENT_KEY } = require('../site.js');

const KEY = 'phc_' + 'k'.repeat(40);
const account = fs.readFileSync(path.join(__dirname, '../account.html'), 'utf8');

function fakeEnv({ config, stored = null, nav = {}, fetchFails = false } = {}) {
  const store = new Map(stored ? [[CONSENT_KEY, stored]] : []);
  const body = { children: [], appendChild(n) { this.children.push(n); n.parentNode = this; }, removeChild(n) { this.children = this.children.filter(c => c !== n); n.parentNode = null; } };
  const el = () => ({ style: {}, attrs: {}, children: [], setAttribute(k, v) { this.attrs[k] = v; }, appendChild(n) { this.children.push(n); } });
  const sent = [];
  const inits = [];
  const fetches = [];
  const window = {
    // A stand-in for the PostHog client so the loader stub is skipped.
    posthog: {
      init: (key, opts) => inits.push({ key, opts }),
      capture: (event, props) => sent.push({ event, props }),
      identify: (id, props) => sent.push({ identify: id, props }),
      opt_out_capturing: () => sent.push({ optOut: true }),
      opt_in_capturing: () => {}
    }
  };
  const document = { body, readyState: 'complete', createElement: el, getElementsByTagName: () => [], addEventListener() {} };
  const fetch = async url => {
    fetches.push(url);
    if (fetchFails) throw new Error('offline');
    return { ok: true, json: async () => config };
  };
  const site = createSite({ window, document, navigator: nav, storage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) }, fetch });
  return { site, sent, inits, fetches, body, store };
}
const banner = body => body.children.find(n => n.id === 'lb-consent');
const buttons = node => node.children.filter(c => c.onclick);

test('no PostHog key: everything is a no-op (no banner, no PostHog, nothing queued)', async () => {
  const t = fakeEnv({ config: { purchaseMode: 'checkout', analytics: null } });
  t.site.track('visit', { path: '/' });
  t.site.identify('uid-1');
  const cfg = await t.site.ready;
  assert.deepEqual(cfg, { purchaseMode: 'checkout', analyticsEnabled: false });
  t.site.track('sign_up');
  t.site.track('checkout_started');
  assert.equal(t.inits.length, 0);
  assert.equal(t.sent.length, 0);
  assert.equal(t.site._queueLength(), 0);
  assert.equal(banner(t.body), undefined);
});

test('config failure falls back to checkout with analytics off', async () => {
  const t = fakeEnv({ fetchFails: true });
  t.site.track('visit');
  assert.deepEqual(await t.site.ready, { purchaseMode: 'checkout', analyticsEnabled: false });
  assert.equal(t.site.getPurchaseMode(), 'checkout');
  assert.equal(t.sent.length, 0);
  assert.deepEqual(t.fetches, ['/api/public-config']);
});

test('waitlist mode is read from config; unknown modes fall back to checkout', async () => {
  assert.equal((await fakeEnv({ config: { purchaseMode: 'waitlist' } }).site.ready).purchaseMode, 'waitlist');
  assert.equal((await fakeEnv({ config: { purchaseMode: 'free-money' } }).site.ready).purchaseMode, 'checkout');
});

test('with a key, nothing is sent until the visitor allows analytics; then queued events flush', async () => {
  const t = fakeEnv({ config: { purchaseMode: 'checkout', analytics: { key: KEY, host: 'https://us.i.posthog.com' } } });
  t.site.track('visit', { path: '/' });
  await t.site.ready;
  t.site.identify('uid-1', { isPro: false });
  t.site.track('sign_up', { method: 'email' });
  assert.equal(t.inits.length, 0, 'PostHog must not load before consent');
  assert.equal(t.sent.length, 0);
  const b = banner(t.body);
  assert.ok(b, 'consent banner shown');
  const [allow] = buttons(b);
  assert.equal(allow.textContent, 'Allow analytics');
  allow.onclick();
  assert.equal(t.store.get(CONSENT_KEY), 'granted');
  assert.equal(banner(t.body), undefined);
  assert.equal(t.inits.length, 1);
  assert.equal(t.inits[0].key, KEY);
  assert.equal(t.inits[0].opts.autocapture, false);
  assert.equal(t.inits[0].opts.disable_session_recording, true);
  assert.deepEqual(t.sent.map(s => s.event || s.identify), ['visit', 'uid-1', 'sign_up']);
  t.site.track('checkout_started', { purchase_type: 'pro' });
  assert.equal(t.sent.at(-1).event, 'checkout_started');
  // Query strings (referral codes, payment flags) are stripped before send.
  const e = t.inits[0].opts.before_send({ properties: { $current_url: 'https://learnbot.us/account?ref=abc#x' } });
  assert.equal(e.properties.$current_url, 'https://learnbot.us/account');
});

test('declining drops queued events and never loads PostHog', async () => {
  const t = fakeEnv({ config: { analytics: { key: KEY, host: 'https://us.i.posthog.com' } } });
  t.site.track('visit');
  await t.site.ready;
  const seen = [];
  t.site.onConsentChange(v => seen.push(v));
  buttons(banner(t.body))[1].onclick();
  t.site.track('sign_up');
  assert.deepEqual(seen, ['denied']);
  assert.equal(t.store.get(CONSENT_KEY), 'denied');
  assert.equal(t.inits.length, 0);
  assert.equal(t.sent.length, 0);
  assert.equal(t.site._queueLength(), 0);
});

test('Global Privacy Control and Do Not Track mean no, without asking', async () => {
  for (const nav of [{ globalPrivacyControl: true }, { doNotTrack: '1' }]) {
    const t = fakeEnv({ config: { analytics: { key: KEY, host: 'https://us.i.posthog.com' } }, nav, stored: 'granted' });
    t.site.track('visit');
    await t.site.ready;
    t.site.setConsent('granted');
    assert.equal(t.site.getConsent(), 'denied');
    assert.equal(banner(t.body), undefined);
    assert.equal(t.inits.length, 0);
    assert.equal(t.sent.length, 0);
  }
});

test('a stored "granted" choice sends without showing the banner again', async () => {
  const t = fakeEnv({ config: { analytics: { key: KEY, host: 'https://us.i.posthog.com' } }, stored: 'granted' });
  t.site.track('visit');
  await t.site.ready;
  assert.equal(banner(t.body), undefined);
  assert.deepEqual(t.sent.map(s => s.event), ['visit']);
  t.site.resetConsent();
  assert.ok(banner(t.body), 'resetting shows the banner again');
});

test('account page raises sign_up and checkout_started; "paid" never comes from the browser', () => {
  assert.match(account, /track\('sign_up',\{method:'email'/);
  // checkout_started is recorded after the user check and before redirect/popup.
  const start = account.indexOf("function startCheckout(type = 'pro')");
  const body = account.slice(start, account.indexOf('// Poll for popup close', start));
  const tracked = body.indexOf("track('checkout_started'");
  assert.ok(tracked > body.indexOf("if (!user?.uid)"));
  assert.ok(tracked < body.indexOf('window.location.href = paymentLink'));
  assert.ok(tracked < body.indexOf('window.open('));
  assert.doesNotMatch(account + fs.readFileSync(path.join(__dirname, '../site.js'), 'utf8'), /track\(\s*['"]paid['"]/);
  // No email addresses are sent to analytics.
  assert.doesNotMatch(account, /identifyUser\([^)]*email/);
});
