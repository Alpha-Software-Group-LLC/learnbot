// Runs the real Supabase migrations in an in-memory Postgres (PGlite) with a
// minimal stand-in for Supabase's auth schema and roles, then checks who can
// read and write what. Needs the dev dependency @electric-sql/pglite.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let PGlite;
try { ({ PGlite } = await import('@electric-sql/pglite')); } catch { PGlite = null; }
const skip = PGlite ? false : 'install dev dependencies (npm i) to run the database tests';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = join(here, '..', 'supabase', 'migrations');

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const C = 'cccccccc-0000-4000-8000-00000000000c';
let db;

const SUPABASE_STUB = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth;
  grant usage on schema auth to anon, authenticated, service_role;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant execute on function auth.uid() to anon, authenticated, service_role;
`;

// Run as a role, like PostgREST does for a request.
async function as(role, uid, sql, params = []) {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(`set role ${role}`);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec('reset role');
  }
}
const user = (uid, sql, params) => as('authenticated', uid, sql, params);
const server = (sql, params) => as('service_role', null, sql, params);
async function rejects(promise) {
  await assert.rejects(promise);
}

before(async () => {
  if (skip) return;
  db = new PGlite();
  await db.exec(SUPABASE_STUB);
  for (const f of readdirSync(migrations).sort()) {
    await db.exec(readFileSync(join(migrations, f), 'utf8'));
  }
  await db.exec(`
    insert into auth.users (id, email, raw_user_meta_data) values
      ('${A}', 'a@example.org', '{"full_name":"Ada"}'),
      ('${B}', 'b@example.org', '{}'),
      ('${C}', 'c@example.org', '{}');
  `);
});

test('a new sign in gets its own record with server defaults', { skip }, async () => {
  const { rows } = await user(A, 'select data from public.users');
  assert.equal(rows.length, 1, 'sees only their own record');
  const d = rows[0].data;
  assert.equal(d.name, 'Ada');
  assert.equal(d.isPro, false);
  assert.equal(d.learnTokens, 10);
  assert.equal(d.referralCode, A.slice(0, 8));
});

test("nobody reads another person's record", { skip }, async () => {
  const { rows } = await user(B, `select id from public.users where id = '${A}'`);
  assert.equal(rows.length, 0);
  const anon = await as('anon', null, 'select 1 from public.users').catch(e => e);
  assert.ok(anon instanceof Error, 'signed out has no access at all');
});

test('the browser cannot grant Pro, mint tokens or credit referrals', { skip }, async () => {
  await user(A, `update public.users set data = data || '{"isPro":true,"learnTokens":9999,"referralCredited":true,"xp":50}'::jsonb where id = '${A}'`);
  // A full replace (what a Firestore set() without merge did) is guarded the same way.
  await user(A, `update public.users set data = '{"name":"Ada","xp":60}'::jsonb where id = '${A}'`);
  const { rows } = await server(`select data from public.users where id = '${A}'`);
  const d = rows[0].data;
  assert.equal(d.isPro, false);
  assert.equal(d.learnTokens, 10);
  assert.equal(d.referralCredited, false);
  assert.equal(d.xp, 60, 'ordinary fields still save');
  assert.equal(d.name, 'Ada');
  // Writing someone else's record changes nothing.
  const other = await user(B, `update public.users set data = '{"name":"x"}'::jsonb where id = '${A}'`);
  assert.equal(other.affectedRows, 0);
});

test('Ranks shows usernames and study totals only', { skip }, async () => {
  const now = Date.now();
  await user(A, `update public.users set data = data || $1::jsonb where id = '${A}'`, [JSON.stringify({
    username: 'ada_l', sessions: [{ time: now, duration: 30 }, { time: new Date(now).toISOString(), duration: 15 },
      { time: 'garbage', duration: 5 }, { time: now - 30 * 86400000, duration: 100 }] })]);
  const { rows } = await user(B, 'select * from public.lb_leaderboard()');
  assert.equal(rows.length, 1, 'only people with a username');
  const r = rows[0];
  assert.deepEqual(Object.keys(r).sort(), ['rank_id', 'tier', 'total_minutes', 'username', 'weekly_minutes', 'weekly_target', 'xp']);
  assert.equal(r.username, 'ada_l');
  assert.equal(r.total_minutes, 150);
  assert.equal(r.weekly_minutes, 45, 'this week only; an unreadable time is left out');
  assert.notEqual(r.rank_id, A, 'no account id');
  assert.equal((await user(B, `select public.lb_username_taken('ADA_L') t`)).rows[0].t, true);
  assert.equal((await user(A, `select public.lb_username_taken('ada_l') t`)).rows[0].t, false, 'your own name is not taken from you');
});

test('classrooms: teacher creates, students join by code, outsiders see nothing', { skip }, async () => {
  await rejects(user(B, `insert into public.classrooms (id, data) values ('c1', '{"teacherId":"${A}"}')`));
  await user(A, `insert into public.classrooms (id, data) values ('c1', '{"teacherId":"${A}","name":"Bio","joinCode":"BIO123","studentIds":[],"students":[]}')`);
  assert.equal((await user(B, 'select id from public.classrooms')).rows.length, 0);
  const joined = (await user(B, `select public.lb_join_classroom('bio123', 'Bo', 'bo_b') j`)).rows[0].j;
  assert.deepEqual(joined, { id: 'c1', name: 'Bio' });
  assert.equal((await user(B, 'select id from public.classrooms')).rows.length, 1);
  assert.equal((await user(C, 'select id from public.classrooms')).rows.length, 0);
  assert.equal((await user(C, `select public.lb_join_classroom('nope', '', '') j`)).rows[0].j, null);
  const upd = await user(B, `update public.classrooms set data = data || '{"studentIds":[]}'::jsonb where id = 'c1'`);
  assert.equal(upd.affectedRows, 0, 'a student cannot change the class');
  const board = (await user(A, `select * from public.lb_classroom_leaderboard('c1')`)).rows;
  assert.equal(board.length, 1);
  assert.deepEqual(Object.keys(board[0]).sort(), ['name', 'tier', 'total_minutes', 'uid', 'xp']);
  assert.equal((await user(C, `select * from public.lb_classroom_leaderboard('c1')`)).rows.length, 0);
});

test('organizations: members read, the admin edits, joining by invite code', { skip }, async () => {
  await user(A, `insert into public.organizations (id, data) values ('o1', '{"adminId":"${A}","name":"School","type":"education","inviteCode":"SCH999","memberIds":["${A}"],"members":[]}')`);
  assert.equal((await user(B, 'select id from public.organizations')).rows.length, 0);
  const org = (await user(B, `select public.lb_join_organization('sch999', 'Bo') o`)).rows[0].o;
  assert.equal(org.id, 'o1');
  assert.equal(org.members.at(-1).role, 'student');
  assert.equal(org.members.at(-1).email, 'b@example.org');
  assert.equal((await user(B, 'select id from public.organizations')).rows.length, 1);
  assert.equal((await user(B, `select data->>'organizationId' o from public.users where id = '${B}'`)).rows[0].o, 'o1');
  assert.equal((await user(B, `update public.organizations set data = data || '{"name":"x"}'::jsonb`)).affectedRows, 0);
  assert.equal((await user(A, `update public.organizations set data = data || '{"name":"School 2"}'::jsonb`)).affectedRows, 1);
});

test('payments are server only and count once', { skip }, async () => {
  await rejects(user(A, `select * from public.payments`));
  await rejects(user(A, `select public.lb_record_payment('cs_1', '${A}', 'pro', null, 500, 'usd', '')`));
  const first = (await server(`select public.lb_record_payment('cs_1', '${A}', 'pro', null, 500, 'usd', '') r`)).rows[0].r;
  assert.equal(first.recorded, true);
  const again = (await server(`select public.lb_record_payment('cs_1', '${A}', 'pro', null, 500, 'usd', '') r`)).rows[0].r;
  assert.equal(again.recorded, false);
  assert.equal((await user(A, 'select data->>\'isPro\' p from public.users')).rows[0].p, 'true');
  const pack = (await server(`select public.lb_record_payment('cs_2', '${B}', 'tokens', 50, 300, 'usd', '') r`)).rows[0].r;
  assert.equal(pack.balance, 60);
  await server(`select public.lb_record_payment('cs_2', '${B}', 'tokens', 50, 300, 'usd', '')`);
  assert.equal((await user(B, `select (data->>'learnTokens')::int t from public.users`)).rows[0].t, 60, 'webhook plus redirect check credit once');
});

test('tokens: spend, refuse when short, Pro is free', { skip }, async () => {
  const spend = async (uid, cost) => (await server(`select public.lb_spend_tokens('${uid}', ${cost}) r`)).rows[0].r;
  assert.deepEqual(await spend(C, 2), { ok: true, isPro: false, balance: 8 });
  assert.equal((await spend(C, 9)).reason, 'INSUFFICIENT');
  assert.deepEqual(await spend(A, 2), { ok: true, isPro: true });
  await rejects(user(C, `select public.lb_spend_tokens('${C}', 0)`));
});

test('referrals credit both people once, never yourself', { skip }, async () => {
  const credit = async (uid, code) => (await server(`select public.lb_credit_referral('${uid}', '${code}', 10) r`)).rows[0].r;
  assert.equal((await credit(C, C.slice(0, 8))).reason, 'SELF');
  assert.equal((await credit(C, B.slice(0, 8))).reason, 'ALREADY', 'a processed account is not credited later');
  const fresh = 'dddddddd-0000-4000-8000-00000000000d';
  await db.exec(`insert into auth.users (id, email) values ('${fresh}', 'd@example.org')`);
  const r = await credit(fresh, B.slice(0, 8).toUpperCase());
  assert.equal(r.credited, true);
  assert.equal(r.balance, 20);
  assert.equal((await credit(fresh, B.slice(0, 8))).reason, 'ALREADY');
  const b = (await server(`select data from public.users where id = '${B}'`)).rows[0].data;
  assert.equal(b.learnTokens, 70);
  assert.equal(b.referralCount, 1);
});

test('feedback: signed-in people send it, nobody reads it from the browser', { skip }, async () => {
  await user(A, `insert into public.feedback (data) values ('{"message":"hi"}')`);
  await rejects(user(A, 'select * from public.feedback'));
  await rejects(user(A, `insert into public.feedback (data, created_by) values ('{}', '${B}')`));
  await rejects(as('anon', null, `insert into public.feedback (data) values ('{}')`));
});
