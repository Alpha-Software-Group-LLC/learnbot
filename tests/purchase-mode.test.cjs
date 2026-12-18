const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');

const mod = import(pathToFileURL(path.join(__dirname, '../api/public-config.js')).href);
const account = fs.readFileSync(path.join(__dirname, '../account.html'), 'utf8');
const KEY = 'phc_' + 'x'.repeat(40);

function call(handler, method = 'GET') {
  const out = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(n) { this.code = n; return this; }, json(v) { this.body = v; return this; } };
  handler({ method }, out);
  return out;
}

test('purchase mode defaults to checkout (what learnbot.us runs today)', async () => {
  const { publicConfig } = await mod;
  assert.equal(publicConfig({}).purchaseMode, 'checkout');
  assert.equal(publicConfig({ LEARNBOT_PURCHASE_MODE: '' }).purchaseMode, 'checkout');
  for (const junk of ['Waitlist ', 'WAITLIST']) assert.equal(publicConfig({ LEARNBOT_PURCHASE_MODE: junk }).purchaseMode, 'waitlist');
  for (const junk of ['wait-list', 'off', 'true', '1', 'stripe']) assert.equal(publicConfig({ LEARNBOT_PURCHASE_MODE: junk }).purchaseMode, 'checkout', junk);
  assert.equal(publicConfig({ LEARNBOT_PURCHASE_MODE: 'checkout' }).purchaseMode, 'checkout');
});

test('analytics config is null without a key and only exposes PostHog project keys', async () => {
  const { publicConfig } = await mod;
  assert.equal(publicConfig({}).analytics, null);
  assert.equal(publicConfig({ POSTHOG_PROJECT_KEY: '   ' }).analytics, null);
  // Personal API keys (phx_) can read data and must never reach the browser.
  assert.equal(publicConfig({ POSTHOG_PROJECT_KEY: 'phx_' + 'y'.repeat(40) }).analytics, null);
  assert.equal(publicConfig({ POSTHOG_PROJECT_KEY: 'sk_live_abc' }).analytics, null);
  assert.deepEqual(publicConfig({ POSTHOG_PROJECT_KEY: KEY }).analytics, { key: KEY, host: 'https://us.i.posthog.com' });
  assert.equal(publicConfig({ POSTHOG_PROJECT_KEY: KEY, POSTHOG_HOST: 'https://eu.i.posthog.com/' }).analytics.host, 'https://eu.i.posthog.com');
  assert.equal(publicConfig({ POSTHOG_PROJECT_KEY: KEY, POSTHOG_HOST: 'http://evil.example' }).analytics.host, 'https://us.i.posthog.com');
  assert.equal(publicConfig({ POSTHOG_PROJECT_KEY: KEY, POSTHOG_HOST: 'not a url' }).analytics.host, 'https://us.i.posthog.com');
});

test('config endpoint: GET only, short cache, never echoes other env vars', async () => {
  const { createHandler } = await mod;
  const env = { LEARNBOT_PURCHASE_MODE: 'waitlist', STRIPE_SECRET_KEY: 'sk_test_never', POSTHOG_PROJECT_KEY: KEY };
  const ok = call(createHandler(env));
  assert.equal(ok.code, 200);
  assert.match(ok.headers['Cache-Control'], /max-age=60/);
  assert.deepEqual(Object.keys(ok.body).sort(), ['analytics', 'purchaseMode']);
  assert.equal(ok.body.purchaseMode, 'waitlist');
  assert.doesNotMatch(JSON.stringify(ok.body), /sk_test_never/);
  assert.equal(call(createHandler(env), 'POST').code, 405);
});

test('account page: paywall and token shop follow the flag', () => {
  // The paywall renders the waitlist only in waitlist mode, else the Stripe button.
  assert.match(account, /\{purchaseMode==='waitlist'\?<div className="mb-3"><LaunchWaitlist compact source="paywall"[^]*?:<button onClick=\{\(\)=>startCheckout\('pro'\)\}/);
  // Token packs are hidden in waitlist mode.
  assert.match(account, /\{purchaseMode==='waitlist'\?<p[^>]*>Token packs open with the Premium launch\.[^]*?\]\.map\(pack=>/);
  // startCheckout refuses to open Stripe unless the mode is checkout.
  assert.match(account, /function startCheckout\(type = 'pro'\) \{\n  if \(purchaseMode !== 'checkout'\) \{[^}]*return;\n  \}/);
  // Mode comes from the shared runtime and defaults to checkout.
  assert.match(account, /useState\(\(\)=>window\.LearnBotSite\?window\.LearnBotSite\.getPurchaseMode\(\):'checkout'\)/);
  assert.match(account, /<script src="\/site\.js"><\/script>/);
  // The old hard-coded PostHog key slot is gone.
  assert.doesNotMatch(account, /window\.POSTHOG_KEY/);
});

test('static routes serve the shared runtime', () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '../vercel.json'), 'utf8'));
  const route = vercel.routes.find(r => r.dest === '/$1' && new RegExp('^' + r.src + '$').test('/site.js'));
  assert.ok(route, '/site.js must not fall through to index.html');
  for (const page of ['../index.html', '../study/index.html']) {
    assert.match(fs.readFileSync(path.join(__dirname, page), 'utf8'), /<script defer src="\/site\.js"><\/script>/, page);
  }
});
