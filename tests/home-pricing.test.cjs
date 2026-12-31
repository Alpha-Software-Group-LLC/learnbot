const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const read = (f) => readFileSync(join(__dirname, '..', f), 'utf8');

test('the home page promises only what the account page gives', () => {
  const home = read('index.html');
  const account = read('account.html');
  const pricing = home.slice(home.indexOf('id="pricing"'));
  assert.match(pricing, /\$5 <small>once, no subscription/);
  assert.match(account, /\$5 Lifetime/);
  const days = account.match(/TRIAL_DAYS\s*=\s*(\d+)/)[1];
  assert.ok(pricing.includes(`courses and deadlines free for ${days} days`));
  assert.ok(pricing.includes(`free ${days} days`));
  const courses = account.match(/!hasAccess&&courses\.length>=(\d+)/)[1];
  const deadlines = account.match(/!hasAccess&&deadlines\.length>=(\d+)/)[1];
  assert.ok(pricing.includes(`Up to ${courses} courses`));
  assert.ok(pricing.includes(`Up to ${deadlines} deadlines`));
});
