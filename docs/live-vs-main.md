# What is live on learnbot.us vs. the repo

Checked 2026-12-18 by fetching the public site and comparing each file byte-for-byte
with every branch and commit in `Alpha-Software-Group-LLC/learnbot`. I had no access
to the Vercel dashboard, so deployment metadata (which commit or CLI upload produced
production) is **not** verified. It is inferred from the content below.

## Refs in the repo

| Ref | Tip | Relation to `main` (93fcefc) |
|---|---|---|
| `main`, `codex/learnbot-try-first` | 93fcefc, Dec 9 "Wrap long study goals… (#7)" | same commit |
| `release/google-account-entry` | b236ae2, Dec 3 | 1 commit ahead (Google sign-in), 1 behind |
| `release/academic-landing` | d116582, Dec 2 | 1 ahead, 2 behind |
| `draft/learnbot-focus-studio` | 9627a3a, Dec 2 | 2 ahead, 3 behind |
| `draft/supabase-waitlist` | 700750b, Dec 2 | 3 ahead, 3 behind |
| `release/learnbot-launch-waitlist` | 31d0e78, Dec 2 | 3 ahead, 4 behind |
| `fix/profile-load-retry` | c2cddb0, Dec 2 | 1 ahead, 4 behind |
| `claude/sleepy-gates-j244w2` | 00b8594, Jun 13 | 0 ahead (already in main) |
| `claude/learnbot-audit-strategy-OJwXo` | b51d449, Mar 16 | 5 ahead, 10 behind |

There are no tags. `vercel.json` has routes and function timeouts only: no env vars and no
project or branch settings.

## Live vs. `main`, file by file

| Path | Live | Matches |
|---|---|---|
| `/` (index.html) | 200 | **identical to main** (also #5 2333ca7, which is when it last changed) |
| `/landing.css`, `/sw.js`, `/brand/learnbot-logo.jpg` | 200 | identical to main |
| `/study/` index, app.js, engine.js, paper.css, manifest | 200 | identical to main |
| `/study/style.css`, `/study/sw.js` | 200 | **match 2333ca7 (#5, Dec 2)**. Main's #7 fix (Dec 9: wrapping, cache `shell-v3`) is **not live** |
| `/account` (account.html) | 200 | **matches no commit on any branch** (blob `43fe73c`) |
| `GET /api/verify-payment`, `/api/webhook`, `/api/coach` | 405 | functions exist |
| `GET /api/waitlist`, `/api/referral` | **404** | **not deployed** |

### What the live `/account` is

The closest commit is 48e8d38 (Mar 2026, "update CTA button text"), with 102 differing lines.
The live file is that app plus the new academic sign-in form from #5 (2333ca7). Compared with
`main`, the live account page:

- **has working Stripe checkout**: Payment Link `buy.stripe.com/9B64gs9BV17q4ucgAqawo00` with
  `client_reference_id`, popup on desktop and redirect on mobile, then `/api/verify-payment`.
  `main` has the **same checkout code**.
- has **no PostHog** snippet (`main` has one with `POSTHOG_KEY = ""`, so it is off).
- has **no `LaunchWaitlist`** component. On `main` the component is *defined but never
  rendered*: #4/#5 replaced the old landing page that rendered it, so on `main` today
  checkout is still the only purchase path in the UI.
- credits referrals **client-side** and deducts AI tokens **client-side**, with
  `STARTING_TOKENS = 5`. `main` has the server-side token economy from 4d6019a
  (`/api/referral`, server-side token balance in `/api/coach`, `STARTING_TOKENS = 10`).

`Last-Modified` headers: `/` Dec 7 2026; `/account` Dec 11 2026.

### Conclusion

Production was not deployed from `main` or from any pushed branch. The most likely cause is a
CLI deploy (`vercel --prod`) from a local working tree: #5-era static files plus an older,
uncommitted account page and older API functions. **Merging anything to `main` will, if Vercel
auto-deploys `main`, ship all of main's drift at once**, not just the change in that PR:

1. server-side token economy and `/api/referral` (new users start with 10 tokens, not 5);
2. `/api/waitlist` goes live (it writes only when `VERCEL_ENV=production`);
3. the #7 study-page CSS fix;
4. this PR's flag and funnel events.

Items 1–2 depend on the deployed **Firestore rules**. The repo's `firestore.rules` blocks client
writes to `learnTokens` and referral fields. I could not check which rules are live. If the
repo's rules are already live, the client-side token code on the live site is already being
rejected.

A founder should confirm in Vercel (Deployments → Production → Source) what production was
built from before merging.
