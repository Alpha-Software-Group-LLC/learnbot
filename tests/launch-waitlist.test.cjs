const fs = require('node:fs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const source = fs.readFileSync(new URL('file://' + __dirname + '/../api/waitlist.js'), 'utf8');
const mod = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

function request(body, headers = {}, method = 'POST') {
  return { body, method, headers: { host: 'learnbot.us', origin: 'https://learnbot.us', 'content-type': 'application/json', ...headers } };
}

async function run(req, save) {
  const { createHandler } = await mod;
  const out = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(n) { this.code = n; return this; }, json(v) { this.body = v; return this; } };
  await createHandler(save)(req, out);
  return out;
}

test('valid email normalized; success requires a completed save', async () => {
  const calls = [];
  const result = await run(request({ email: ' NEW+learn@example.org ', website: '' }), async email => { calls.push(email); return true; });
  assert.equal(result.code, 200);
  assert.deepEqual(calls, ['new+learn@example.org']);
  assert.deepEqual(result.body, { ok: true });
});

test('rejects invalid addresses, cross-site forms, and honeypot submissions', async () => {
  const never = async () => assert.fail('must not save');
  for (const email of ['invalid', 'a..b@example.org', 'a@-example.org', 'a@example', 'a@b@x.org']) {
    assert.equal((await run(request({ email }), never)).code, 400);
  }
  assert.equal((await run(request({ email: 'a@example.org', website: 'bot' }), never)).code, 400);
  assert.equal((await run(request({ email: 'a@example.org' }, { origin: 'https://unrelated.example' }), never)).code, 403);
  assert.equal((await run(request({ email: 'a@example.org' }, { 'content-length': '1025' }), never)).code, 413);
  assert.equal((await run(request({}, {}, 'GET'), never)).code, 405);
});

test('backend failure or quota never tells the subscriber they joined', async () => {
  const req = request({ email: 'a@example.org' });
  assert.equal((await run(req, async () => { throw Error('test only'); })).code, 503);
  assert.equal((await run(req, async () => false)).code, 429);
});

test('Firestore transaction only touches waitlist namespaces and deduplicates', async () => {
  const { saveSignup } = await mod;
  const store = new Map();
  const db = { collection: c => ({ doc: d => c + '/' + d }), async runTransaction(work) {
    return work({
      get: async key => ({ exists: store.has(key), data: () => store.get(key) }),
      set: (key, value) => store.set(key, value),
      create: (key, value) => { assert(!store.has(key)); store.set(key, value); }
    });
  }};
  assert.equal(await saveSignup(db, 'a@example.org', 0), true);
  assert.equal(await saveSignup(db, 'a@example.org', 1000), true);
  assert.equal(store.size, 2);
  const entry = [...store.entries()].find(([k]) => k.startsWith('learnbotLaunchWaitlist/'));
  assert.match(entry[0], /\/[0-9a-f]{64}$/);
  assert.equal(entry[1].email, 'a@example.org');
  assert.equal(entry[1].offer, 'lifetime-premium-5usd');
  assert.equal(store.get('learnbotLaunchWaitlistControl/hourly').count, 1);
  store.set('learnbotLaunchWaitlistControl/hourly', {hour:0,count:120});
  assert.equal(await saveSignup(db, 'b@example.org', 0), false);
  assert.equal(await saveSignup(db, 'b@example.org', 3600000), true);
  assert.equal(store.size, 3);
});

test('production storage is disabled in preview', async () => {
  const before = process.env.VERCEL_ENV;
  try {
    process.env.VERCEL_ENV = 'preview';
    assert.equal((await run(request({ email: 'a@example.org' }))).code, 503);
  } finally {
    if (before === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = before;
  }
});
