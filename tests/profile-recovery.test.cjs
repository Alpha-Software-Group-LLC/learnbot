const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function between(start, end) {
  const left = page.indexOf(start), right = page.indexOf(end, left + start.length);
  assert.ok(left >= 0 && right > left);
  return page.slice(left, right);
}
const entry = between('async function enterAccount(', 'async function saveUserData(');
const google = between('async function signInWithGoogle(', 'async function logout(');
const existing = { uid: 'returning-user', email: 'test@example.invalid' };
const valid = { exists: true, data: () => ({ sessions: ['kept'], username: 'returning', onboardingCompleted: true }) };
const missing = { exists: false, metadata: { fromCache: false } };
const readError = () => Promise.reject(Object.assign(new Error('simulated error'), { code: 'unavailable' }));

function harness(nextRead, opts = {}) {
  const state = {}, writes = [];
  let read = nextRead;
  const auth = {
    currentUser: existing,
    signInWithPopup: async () => ({ user: existing, additionalUserInfo: { isNewUser: !!opts.newGoogleUser } }),
  };
  const sandbox = {
    auth, console: { error() {} }, referredBy: null, STARTING_TOKENS: 10,
    profileAttempt: { current: 0 }, interactiveAuth: { current: false },
    firebase: { auth: { GoogleAuthProvider: function () {} } },
    db: { collection: collection => ({ doc: uid => ({
      get: () => read(collection, uid),
      set: async value => { writes.push({ collection, uid, value }); },
    }) }) },
    window: { identifyUser() {} }, getMonday: () => 'demo-monday', creditReferral: async () => {},
  };
  for (const [, name] of [...(entry + google).matchAll(/\b(set[A-Z]\w*)\(/g)]) {
    sandbox[name] = value => { state[name] = value; };
  }
  vm.createContext(sandbox);
  vm.runInContext(entry + google, sandbox);
  return { ...sandbox, state, writes, useRead: fn => { read = fn; } };
}

test('failed read shows retry state, never enters app, and retries the same user', async () => {
  const h = harness(readError);
  await h.enterAccount(existing);
  assert.equal(h.state.setLoading, false);
  assert.equal(h.state.setProfileIssue, 'failed');
  assert.notEqual(h.state.setView, 'app');
  assert.equal(h.writes.length, 0);
  h.useRead(async (collection, uid) => {
    assert.equal(collection, 'users'); assert.equal(uid, existing.uid);
    return valid;
  });
  await h.enterAccount(existing);
  assert.equal(h.state.setProfileIssue, null);
  assert.equal(h.state.setView, 'app');
  assert.deepEqual(h.state.setSessions, ['kept']);
});

test('missing returning profile does not recreate an empty Google account', async () => {
  const h = harness(async () => missing);
  await h.signInWithGoogle();
  assert.equal(h.state.setProfileIssue, 'missing');
  assert.notEqual(h.state.setView, 'app');
  assert.equal(h.writes.length, 0);
});

test('missing cached profile never triggers Google initialization', async () => {
  const h = harness(async () => ({ ...missing, metadata: { fromCache: true } }), { newGoogleUser: true });
  await h.signInWithGoogle();
  assert.equal(h.state.setProfileIssue, 'missing');
  assert.equal(h.writes.length, 0);
});

test('a genuinely new Google user with authoritative absence can still start', async () => {
  let first = true;
  const h = harness(async () => { if (first) { first = false; return missing; } return valid; }, { newGoogleUser: true });
  await h.signInWithGoogle();
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].uid, existing.uid);
  assert.equal(h.state.setView, 'app');
});

test('associated organization failure does not partially hydrate the account', async () => {
  const h = harness(async collection => {
    if (collection === 'organizations') return readError();
    return { exists: true, data: () => ({ organizationId: 'example' }) };
  });
  await h.enterAccount(existing);
  assert.equal(h.state.setProfileIssue, 'failed');
  assert.equal(h.state.setUser, null);
  assert.equal(h.state.setSessions, undefined);
  assert.equal(h.writes.length, 0);
});

test('late read from a signed-out identity cannot open the app', async () => {
  let resolve;
  const h = harness(() => new Promise(r => { resolve = r; }));
  const pending = h.enterAccount(existing);
  h.auth.currentUser = null;
  resolve(valid);
  await pending;
  assert.notEqual(h.state.setView, 'app');
  assert.equal(h.state.setSessions, undefined);
});

test('optional analytics bootstrap parses even with analytics disabled', () => {
  const script = page.match(/<script>([\s\S]*?)<\/script>/)[1];
  const window = {};
  vm.runInNewContext(script, { window });
  assert.equal(typeof window.identifyUser, 'function');
});
