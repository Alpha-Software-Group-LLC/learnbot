// The browser adapter (lb-supabase.js) against a fake Supabase client.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { create } = require('../lb-supabase.js');

function fakeSupabase() {
  const tables = { users: new Map(), classrooms: new Map(), organizations: new Map(), feedback: new Map() };
  const calls = [];
  let listener = null;
  let session = null;
  const authResult = {};
  function from(table) {
    const filters = [];
    let max = 0;
    const q = {
      select() { return q; },
      eq(col, val) { filters.push([col, val]); return q; },
      limit(n) { max = n; return q; },
      rows() {
        let rows = [...tables[table].entries()].map(([id, data]) => ({ id, data }));
        for (const [col, val] of filters) {
          rows = rows.filter(r => col === 'id' ? r.id === val : String(r.data[col.replace('data->>', '')]) === val);
        }
        return max ? rows.slice(0, max) : rows;
      },
      async maybeSingle() { const r = q.rows(); return { data: r[0] || null, error: null }; },
      then(resolve) { resolve({ data: q.rows(), error: null }); },
      async upsert(row) { calls.push(['upsert', table, row]); tables[table].set(row.id, row.data); return { error: null }; },
      async insert(row) { calls.push(['insert', table, row]); tables[table].set(String(tables[table].size), row.data); return { error: null }; }
    };
    return q;
  }
  const sb = {
    from,
    async rpc(fn, args) { calls.push(['rpc', fn, args]); return { data: { fn }, error: null }; },
    auth: {
      onAuthStateChange(cb) { listener = cb; cb('INITIAL_SESSION', session); return { data: { subscription: { unsubscribe() { listener = null; } } } }; },
      async getSession() { return { data: { session }, error: null }; },
      async signUp(args) { calls.push(['signUp', args]); return authResult.signUp; },
      async signInWithPassword(args) { calls.push(['signIn', args]); return authResult.signIn; },
      async signInWithOAuth(args) { calls.push(['oauth', args]); return { error: null }; },
      async signOut() { calls.push(['signOut']); session = null; return { error: null }; },
      async resetPasswordForEmail(email, opts) { calls.push(['reset', email, opts]); return { error: null }; },
      async updateUser(args) { calls.push(['updateUser', args]); return { error: null }; }
    }
  };
  return {
    lib: { createClient: (url, key) => { calls.push(['createClient', url, key]); return sb; } },
    tables, calls, authResult,
    setSession(s) { session = s; },
    emit(event, s) { session = s; listener && listener(event, s); }
  };
}

const env = { location: { origin: 'https://learnbot.us' }, crypto: require('node:crypto') };
const tick = () => new Promise(r => setTimeout(r, 5));
const cfg = { url: 'https://ref.supabase.co', publishableKey: 'sb_publishable_x' };

test('uses only the publishable key in the browser', () => {
  const f = fakeSupabase();
  create(f.lib, cfg, env);
  assert.deepEqual(f.calls[0], ['createClient', 'https://ref.supabase.co', 'sb_publishable_x']);
});

test('documents: get, set, merge, update with arrayUnion, where queries', async () => {
  const f = fakeSupabase();
  const { db, FieldValue } = create(f.lib, cfg, env);
  const ref = db.collection('users').doc('u1');
  assert.equal((await ref.get()).exists, false);
  await ref.set({ name: 'Ada', xp: 1 });
  await ref.set({ onboardingCompleted: true }, { merge: true });
  assert.deepEqual((await ref.get()).data(), { name: 'Ada', xp: 1, onboardingCompleted: true });
  await ref.set({ xp: 2 });
  assert.deepEqual((await ref.get()).data(), { xp: 2 }, 'set without merge replaces, as in Firestore');
  await db.collection('classrooms').doc('c1').set({ goals: [{ a: 1 }], joinCode: 'X1' });
  await db.collection('classrooms').doc('c1').update({ goals: FieldValue.arrayUnion({ a: 1 }, { a: 2 }), 'stats.total': 5 });
  const c = (await db.collection('classrooms').doc('c1').get()).data();
  assert.deepEqual(c.goals, [{ a: 1 }, { a: 2 }], 'arrayUnion adds only new items');
  assert.equal(c.stats.total, 5);
  await assert.rejects(db.collection('users').doc('missing').update({ xp: 1 }), e => e.code === 'not-found');
  const found = await db.collection('classrooms').where('joinCode', '==', 'X1').limit(1).get();
  assert.equal(found.empty, false);
  assert.equal(found.docs[0].id, 'c1');
  assert.equal((await db.collection('classrooms').where('joinCode', '==', 'nope').get()).empty, true);
  const created = db.collection('organizations').doc();
  assert.match(created.id, /^[0-9a-f]{20}$/);
  assert.throws(() => db.collection('payments'), /Unknown collection/, 'payments are server only');
});

test('feedback is inserted, never upserted or read back', async () => {
  const f = fakeSupabase();
  const { db } = create(f.lib, cfg, env);
  await db.collection('feedback').add({ message: 'hi' });
  assert.deepEqual(f.calls.at(-1), ['insert', 'feedback', { data: { message: 'hi' } }]);
});

test('auth: state changes, tokens, sign up needing email confirmation, error codes', async () => {
  const f = fakeSupabase();
  f.setSession({ access_token: 'tok', user: { id: 'u1', email: 'a@example.org', user_metadata: { full_name: 'Ada' } } });
  const { auth } = create(f.lib, cfg, env);
  const seen = [];
  auth.onAuthStateChanged(u => seen.push(u && u.uid));
  await tick();
  assert.deepEqual(seen, ['u1'], 'called once with the current state');
  assert.equal(auth.currentUser.displayName, 'Ada');
  assert.equal(await auth.currentUser.getIdToken(), 'tok');
  f.emit('TOKEN_REFRESHED', { access_token: 'tok2', user: { id: 'u1' } });
  await tick();
  assert.deepEqual(seen, ['u1'], 'a token refresh is not a new sign in');
  f.emit('SIGNED_OUT', null);
  await tick();
  assert.deepEqual(seen, ['u1', null]);

  f.authResult.signUp = { data: { user: { id: 'u2' }, session: null }, error: null };
  await assert.rejects(auth.createUserWithEmailAndPassword('b@example.org', 'secret1'),
    e => e.code === 'auth/email-confirmation-required' && /confirm/.test(e.message));
  assert.equal(f.calls.find(c => c[0] === 'signUp')[1].options.emailRedirectTo, 'https://learnbot.us/account');
  f.authResult.signUp = { data: {}, error: { code: 'user_already_exists', message: 'User already registered' } };
  await assert.rejects(auth.createUserWithEmailAndPassword('b@example.org', 'secret1'), e => e.code === 'auth/email-already-in-use');
  f.authResult.signIn = { data: {}, error: { code: 'invalid_credentials', message: 'Invalid login credentials' } };
  await assert.rejects(auth.signInWithEmailAndPassword('b@example.org', 'bad'), e => e.code === 'auth/wrong-password');
  f.authResult.signIn = { data: { user: { id: 'u3', email: 'c@example.org' } }, error: null };
  assert.equal((await auth.signInWithEmailAndPassword('c@example.org', 'good')).user.uid, 'u3');
});

test('Google sign in and password reset come back to /account', async () => {
  const f = fakeSupabase();
  const { auth } = create(f.lib, cfg, env);
  auth.signInWithPopup({ providerId: 'google.com' });
  await tick();
  assert.deepEqual(f.calls.find(c => c[0] === 'oauth')[1], { provider: 'google', options: { redirectTo: 'https://learnbot.us/account' } });
  await auth.sendPasswordResetEmail('a@example.org', { url: 'https://evil.example' });
  assert.deepEqual(f.calls.find(c => c[0] === 'reset').slice(1), ['a@example.org', { redirectTo: 'https://learnbot.us/account' }]);
});

test('account.html no longer loads Firebase and uses the server functions', () => {
  const src = readFileSync(resolve(__dirname, '../account.html'), 'utf8');
  assert.doesNotMatch(src, /gstatic\.com\/firebasejs|firebase\.initializeApp|learnbot-93edf/);
  assert.match(src, /supabase-js@2\.\d+\.\d+\/dist\/umd\/supabase\.js" integrity="sha384-/);
  assert.match(src, /<script src="\/lb-supabase\.js"><\/script>/);
  for (const fn of ['lb_leaderboard', 'lb_username_taken', 'lb_join_organization', 'lb_join_classroom', 'lb_classroom_leaderboard']) {
    assert.ok(src.includes(`db.rpc('${fn}'`), fn);
  }
  assert.doesNotMatch(src, /collection\('users'\)\.get\(\)/, 'nobody lists every account');
  assert.doesNotMatch(src, /collection\('users'\)\.where\(/, 'nobody queries other accounts');
});
