const fs = require('node:fs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

// The coach with a stand-in for Firebase: one signed-in student with 10 tokens.
const source = fs.readFileSync(__dirname + '/../api/coach.js', 'utf8').replace(/^import admin .*$/m, 'const admin = globalThis.__admin;');
const user = { learnTokens: 10, isPro: false };
const ref = { update: async v => apply(v) };
const apply = v => { user.learnTokens = typeof v.learnTokens === 'number' ? v.learnTokens : user.learnTokens + v.learnTokens.inc; };
const firestore = () => ({
  collection: () => ({ doc: () => ref }),
  runTransaction: async fn => fn({ get: async () => ({ exists: true, data: () => ({ ...user }) }), update: (_, v) => apply(v) }),
});
firestore.FieldValue = { increment: n => ({ inc: n }) };
globalThis.__admin = { apps: [1], firestore, auth: () => ({ verifyIdToken: async () => ({ uid: 'student-1' }) }) };
const mod = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

async function ask(reply, status = 200) {
  user.learnTokens = 10;
  const sent = {};
  globalThis.fetch = async (url, init) => {
    Object.assign(sent, { url, headers: init.headers, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(reply), { status });
  };
  const out = { setHeader() {}, status(n) { this.code = n; return this; }, json(v) { this.body = v; return this; }, end() { return this; } };
  await (await mod).default({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { prompt: 'Photosynthesis', mode: 'quiz' } }, out);
  return { sent, out };
}

const usage = { input_tokens: 10, output_tokens: 10 };

test('uses a current model with room to think, and reads the answer past the thinking block', async () => {
  const { sent, out } = await ask({
    stop_reason: 'end_turn', usage,
    content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: '{"questions":[]}' }],
  });
  assert.equal(sent.body.model, 'claude-sonnet-5-6');
  assert.deepEqual(sent.body.output_config, { effort: 'low' });
  assert.ok(sent.body.max_tokens >= 4000);
  assert.equal(sent.body.temperature, undefined);
  assert.equal(out.code, 200);
  assert.deepEqual(out.body.result, { questions: [] });
  assert.equal(user.learnTokens, 8);
});

test('a declined, cut-off or failed answer gives the tokens back', async () => {
  for (const [reply, status] of [
    [{ stop_reason: 'refusal', content: [], usage }, 200],
    [{ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"questions":[]}' }], usage }, 200],
    [{ type: 'error', error: { type: 'not_found_error' } }, 404],
  ]) {
    const { out } = await ask(reply, status);
    assert.equal(out.code, 500);
    assert.equal(user.learnTokens, 10);
  }
});
