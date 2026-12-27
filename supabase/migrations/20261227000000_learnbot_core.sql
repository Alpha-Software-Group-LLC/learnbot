-- LearnBot on Supabase: everything that lived in Firestore (learnbot-93edf).
-- Each collection is a table of (id, data jsonb), so the app keeps its document
-- shape. Row-level security decides who reads what; the browser holds only the
-- publishable key. Money, tokens and referrals change only through server-side
-- functions (service_role) or security-definer functions with their own checks.
begin;

-- ---------------------------------------------------------------- helpers

create function public.lb_now_iso()
returns text language sql stable set search_path = '' as $$
  select pg_catalog.to_char(pg_catalog.now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

-- A study session's time: epoch milliseconds (Date.now()) or an ISO string.
create function public.lb_session_time(s jsonb)
returns timestamptz language plpgsql stable set search_path = '' as $$
begin
  if pg_catalog.jsonb_typeof(s->'time') = 'number' then
    return pg_catalog.to_timestamp((s->>'time')::double precision / 1000);
  end if;
  return (s->>'time')::timestamptz;
exception when others then
  return null;
end $$;

create function public.lb_session_minutes(s jsonb)
returns numeric language plpgsql immutable set search_path = '' as $$
begin
  return greatest(coalesce((s->>'duration')::numeric, 0), 0);
exception when others then
  return 0;
end $$;

-- Fields only the server may set. The browser can't mint tokens, grant Pro or
-- credit a referral, also not on the first save of a new account.
create function public.lb_protected_keys()
returns text[] language sql immutable set search_path = '' as $$
  select array['isPro','trialStartDate','stripeSessionId','upgradeDate','createdAt',
               'learnTokens','referralCount','referralCode','referredBy','referralCredited']
$$;

create function public.lb_user_defaults(uid uuid)
returns jsonb language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'isPro', false,
    'trialStartDate', public.lb_now_iso(),
    'createdAt', public.lb_now_iso(),
    'learnTokens', 10,
    'referralCode', pg_catalog.left(uid::text, 8),
    'referralCount', 0,
    'referredBy', null,
    'referralCredited', false)
$$;

-- ---------------------------------------------------------------- tables

create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb check (pg_catalog.jsonb_typeof(data) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.classrooms (
  id text primary key check (length(id) between 1 and 64),
  data jsonb not null default '{}'::jsonb check (pg_catalog.jsonb_typeof(data) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index classrooms_join_code on public.classrooms ((data->>'joinCode'));

create table public.organizations (
  id text primary key check (length(id) between 1 and 64),
  data jsonb not null default '{}'::jsonb check (pg_catalog.jsonb_typeof(data) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index organizations_invite_code on public.organizations ((data->>'inviteCode'));

create table public.payments (
  id text primary key check (length(id) between 1 and 255),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.feedback (
  id text primary key default gen_random_uuid()::text,
  data jsonb not null default '{}'::jsonb check (pg_catalog.length(data::text) <= 20000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index users_username on public.users ((pg_catalog.lower(data->>'username')));
create index users_referral_code on public.users ((data->>'referralCode'));

-- ---------------------------------------------------------------- triggers

create function public.lb_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end $$;

create trigger classrooms_touch before update on public.classrooms for each row execute function public.lb_touch();
create trigger organizations_touch before update on public.organizations for each row execute function public.lb_touch();
create trigger payments_touch before update on public.payments for each row execute function public.lb_touch();

-- Browser writes (role authenticated) keep the protected fields as they were.
create function public.lb_users_guard()
returns trigger language plpgsql set search_path = '' as $$
declare
  k text;
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.data := (new.data - public.lb_protected_keys()) || public.lb_user_defaults(new.id);
    else
      new.id := old.id;
      foreach k in array public.lb_protected_keys() loop
        if old.data ? k then
          new.data := pg_catalog.jsonb_set(new.data, array[k], old.data->k, true);
        else
          new.data := new.data - k;
        end if;
      end loop;
    end if;
  end if;
  new.updated_at := pg_catalog.now();
  return new;
end $$;

create trigger users_guard before insert or update on public.users
  for each row execute function public.lb_users_guard();

-- Every new sign in (email or Google) gets its record, with server defaults.
create function public.lb_handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (id, data) values (
    new.id,
    pg_catalog.jsonb_build_object(
      'name', coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', ''),
      'email', coalesce(new.email, ''),
      'courses', '[]'::jsonb, 'sessions', '[]'::jsonb, 'deadlines', '[]'::jsonb,
      'xp', 0, 'goal', '', 'weeklyTarget', 10, 'streak', 0, 'lastStudyDate', '',
      'longestStreak', 0, 'userType', '', 'username', '', 'weeklyMinutes', 0,
      'totalMinutes', 0, 'onboardingCompleted', false
    ) || public.lb_user_defaults(new.id))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.lb_handle_new_user();

-- ---------------------------------------------------------------- row-level security

alter table public.users enable row level security;
alter table public.classrooms enable row level security;
alter table public.organizations enable row level security;
alter table public.payments enable row level security;
alter table public.feedback enable row level security;

revoke all on table public.users, public.classrooms, public.organizations,
  public.payments, public.feedback from public, anon, authenticated;
grant select, insert, update on table public.users to authenticated;
grant select, insert, update, delete on table public.classrooms to authenticated;
grant select, insert, update, delete on table public.organizations to authenticated;
grant insert on table public.feedback to authenticated;
grant all on table public.users, public.classrooms, public.organizations,
  public.payments, public.feedback to service_role;

-- users: private to the owner. Others see only what the leaderboard functions return.
create policy users_own_select on public.users for select to authenticated
  using (id = auth.uid());
create policy users_own_insert on public.users for insert to authenticated
  with check (id = auth.uid());
create policy users_own_update on public.users for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- classrooms: the teacher and its students. Joining goes through lb_join_classroom.
create policy classrooms_member_select on public.classrooms for select to authenticated
  using (data->>'teacherId' = auth.uid()::text
         or coalesce(data->'studentIds', '[]'::jsonb) ? auth.uid()::text);
create policy classrooms_teacher_insert on public.classrooms for insert to authenticated
  with check (data->>'teacherId' = auth.uid()::text);
create policy classrooms_teacher_update on public.classrooms for update to authenticated
  using (data->>'teacherId' = auth.uid()::text)
  with check (data->>'teacherId' = auth.uid()::text);
create policy classrooms_teacher_delete on public.classrooms for delete to authenticated
  using (data->>'teacherId' = auth.uid()::text);

-- organizations: its members. The creator is adminId; adminIds may list more admins.
create policy organizations_member_select on public.organizations for select to authenticated
  using (data->>'adminId' = auth.uid()::text
         or coalesce(data->'adminIds', '[]'::jsonb) ? auth.uid()::text
         or coalesce(data->'memberIds', '[]'::jsonb) ? auth.uid()::text);
create policy organizations_creator_insert on public.organizations for insert to authenticated
  with check (data->>'adminId' = auth.uid()::text);
create policy organizations_admin_update on public.organizations for update to authenticated
  using (data->>'adminId' = auth.uid()::text
         or coalesce(data->'adminIds', '[]'::jsonb) ? auth.uid()::text)
  with check (data->>'adminId' = auth.uid()::text
         or coalesce(data->'adminIds', '[]'::jsonb) ? auth.uid()::text);
create policy organizations_creator_delete on public.organizations for delete to authenticated
  using (data->>'adminId' = auth.uid()::text);

-- payments: server only (no policy for authenticated).
-- feedback: anyone signed in may send it; nobody reads it from the browser.
create policy feedback_insert on public.feedback for insert to authenticated
  with check (created_by = auth.uid());

-- ---------------------------------------------------------------- browser functions

-- Ranks: usernames and study totals only. No ids, names, emails or sessions.
create function public.lb_leaderboard()
returns table (rank_id text, username text, xp integer, tier integer,
               weekly_minutes integer, total_minutes integer, weekly_target integer)
language sql stable security definer set search_path = '' as $$
  with week as (select pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'utc') at time zone 'utc' as start)
  select pg_catalog.md5(u.id::text),
         u.data->>'username',
         coalesce((u.data->>'xp')::numeric, 0)::integer,
         coalesce((u.data->>'tier')::numeric, 0)::integer,
         coalesce((select sum(public.lb_session_minutes(s)) from pg_catalog.jsonb_array_elements(
                     case when pg_catalog.jsonb_typeof(u.data->'sessions') = 'array' then u.data->'sessions' else '[]'::jsonb end) s
                   where public.lb_session_time(s) >= (select start from week)), 0)::integer,
         coalesce((select sum(public.lb_session_minutes(s)) from pg_catalog.jsonb_array_elements(
                     case when pg_catalog.jsonb_typeof(u.data->'sessions') = 'array' then u.data->'sessions' else '[]'::jsonb end) s), 0)::integer,
         (coalesce((u.data->>'weeklyTarget')::numeric, 10) * 60)::integer
    from public.users u
   where coalesce(u.data->>'username', '') <> ''
   order by 6 desc
   limit 500
$$;

create function public.lb_username_taken(p_username text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users u
                  where pg_catalog.lower(u.data->>'username') = pg_catalog.lower(pg_catalog.btrim(p_username))
                    and u.id <> auth.uid())
$$;

create function public.lb_join_organization(p_code text, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  my_email text;
  org public.organizations%rowtype;
begin
  if me is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select * into org from public.organizations o
   where o.data->>'inviteCode' = pg_catalog.upper(pg_catalog.btrim(p_code)) for update;
  if not found then return null; end if;
  if not coalesce(org.data->'memberIds', '[]'::jsonb) ? me::text then
    select u.email into my_email from auth.users u where u.id = me;
    org.data := pg_catalog.jsonb_set(org.data, '{memberIds}',
      coalesce(org.data->'memberIds', '[]'::jsonb) || pg_catalog.to_jsonb(me::text), true);
    org.data := pg_catalog.jsonb_set(org.data, '{members}',
      coalesce(org.data->'members', '[]'::jsonb) || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'uid', me::text, 'name', pg_catalog.left(coalesce(p_name, ''), 100), 'email', coalesce(my_email, ''),
        'role', case when org.data->>'type' = 'education' then 'student' else 'employee' end,
        'joinedAt', public.lb_now_iso())), true);
    update public.organizations set data = org.data where id = org.id;
  end if;
  update public.users set data = pg_catalog.jsonb_set(data, '{organizationId}', pg_catalog.to_jsonb(org.id), true)
   where id = me;
  return pg_catalog.jsonb_build_object('id', org.id) || org.data;
end $$;

create function public.lb_join_classroom(p_code text, p_name text, p_username text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  room public.classrooms%rowtype;
begin
  if me is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select * into room from public.classrooms c
   where c.data->>'joinCode' = pg_catalog.upper(pg_catalog.btrim(p_code)) for update;
  if not found then return null; end if;
  if not coalesce(room.data->'studentIds', '[]'::jsonb) ? me::text then
    room.data := pg_catalog.jsonb_set(room.data, '{studentIds}',
      coalesce(room.data->'studentIds', '[]'::jsonb) || pg_catalog.to_jsonb(me::text), true);
    room.data := pg_catalog.jsonb_set(room.data, '{students}',
      coalesce(room.data->'students', '[]'::jsonb) || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'uid', me::text, 'name', pg_catalog.left(coalesce(p_name, ''), 100),
        'username', pg_catalog.left(coalesce(p_username, ''), 20), 'joinedAt', public.lb_now_iso())), true);
    update public.classrooms set data = room.data where id = room.id;
  end if;
  return pg_catalog.jsonb_build_object('id', room.id, 'name', room.data->>'name');
end $$;

-- A classroom's leaderboard, for its teacher and students: names and totals only.
create function public.lb_classroom_leaderboard(p_classroom_id text)
returns table (uid text, name text, xp integer, tier integer, total_minutes integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  room jsonb;
begin
  select c.data into room from public.classrooms c where c.id = p_classroom_id;
  if room is null or not (room->>'teacherId' = auth.uid()::text
                          or coalesce(room->'studentIds', '[]'::jsonb) ? auth.uid()::text) then
    return;
  end if;
  return query
    select u.id::text, u.data->>'name',
           coalesce((u.data->>'xp')::numeric, 0)::integer,
           coalesce((u.data->>'tier')::numeric, 0)::integer,
           coalesce((select sum(public.lb_session_minutes(s)) from pg_catalog.jsonb_array_elements(
                       case when pg_catalog.jsonb_typeof(u.data->'sessions') = 'array' then u.data->'sessions' else '[]'::jsonb end) s), 0)::integer
      from public.users u
     where u.id::text in (select pg_catalog.jsonb_array_elements_text(coalesce(room->'studentIds', '[]'::jsonb)))
     order by 5 desc;
end $$;

-- ---------------------------------------------------------------- server functions (service_role only)

-- Spend tokens for an AI action. Pro users spend nothing. Returns
-- {ok, isPro, balance} or {ok:false, reason:'NO_USER'|'INSUFFICIENT', balance}.
create function public.lb_spend_tokens(p_uid uuid, p_cost integer)
returns jsonb language plpgsql set search_path = '' as $$
declare
  d jsonb;
  bal numeric;
begin
  if p_cost is null or p_cost < 0 or p_cost > 100 then raise exception 'bad cost' using errcode = '22023'; end if;
  select u.data into d from public.users u where u.id = p_uid for update;
  if d is null then return '{"ok":false,"reason":"NO_USER"}'::jsonb; end if;
  if (d->>'isPro')::boolean is true then return '{"ok":true,"isPro":true}'::jsonb; end if;
  bal := case when pg_catalog.jsonb_typeof(d->'learnTokens') = 'number' then (d->>'learnTokens')::numeric else 0 end;
  if bal < p_cost then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'INSUFFICIENT', 'balance', bal);
  end if;
  update public.users set data = data || pg_catalog.jsonb_build_object('learnTokens', bal - p_cost, 'updatedAt', public.lb_now_iso())
   where id = p_uid;
  return pg_catalog.jsonb_build_object('ok', true, 'isPro', false, 'balance', bal - p_cost);
end $$;

create function public.lb_add_tokens(p_uid uuid, p_amount integer)
returns numeric language plpgsql set search_path = '' as $$
declare
  bal numeric;
begin
  if p_amount is null or p_amount < 0 or p_amount > 100000 then raise exception 'bad amount' using errcode = '22023'; end if;
  update public.users
     set data = data || pg_catalog.jsonb_build_object(
           'learnTokens', coalesce(case when pg_catalog.jsonb_typeof(data->'learnTokens') = 'number'
                                        then (data->>'learnTokens')::numeric end, 0) + p_amount,
           'updatedAt', public.lb_now_iso())
   where id = p_uid
  returning (data->>'learnTokens')::numeric into bal;
  return bal;
end $$;

-- Record a paid Stripe checkout once. Pro sets isPro; a token pack adds tokens.
-- The webhook and the redirect check may both call it; only the first counts.
create function public.lb_record_payment(p_session_id text, p_uid uuid, p_type text, p_tokens integer,
                                         p_amount bigint, p_currency text, p_email text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  inserted boolean;
  bal numeric;
begin
  if p_type not in ('pro', 'tokens') then raise exception 'bad payment type' using errcode = '22023'; end if;
  if not exists (select 1 from public.users u where u.id = p_uid) then
    return '{"recorded":false,"reason":"NO_USER"}'::jsonb;
  end if;
  insert into public.payments (id, data) values (p_session_id, pg_catalog.jsonb_build_object(
      'userId', p_uid::text, 'type', p_type, 'tokens', case when p_type = 'tokens' then p_tokens end,
      'amount', p_amount, 'currency', p_currency, 'status', 'completed',
      'stripeSessionId', p_session_id, 'customerEmail', coalesce(p_email, ''), 'createdAt', public.lb_now_iso()))
  on conflict (id) do nothing
  returning true into inserted;
  if inserted is not true then
    return '{"recorded":false,"reason":"ALREADY"}'::jsonb;
  end if;
  if p_type = 'tokens' then
    bal := public.lb_add_tokens(p_uid, coalesce(p_tokens, 50));
    return pg_catalog.jsonb_build_object('recorded', true, 'type', 'tokens', 'tokens', coalesce(p_tokens, 50), 'balance', bal);
  end if;
  update public.users set data = data || pg_catalog.jsonb_build_object(
      'isPro', true, 'upgradeDate', public.lb_now_iso(), 'stripeSessionId', p_session_id, 'updatedAt', public.lb_now_iso())
   where id = p_uid;
  return '{"recorded":true,"type":"pro"}'::jsonb;
end $$;

-- Credit a referral once: both people get p_reward tokens. Returns
-- {credited, reason?, balance?}.
create function public.lb_credit_referral(p_uid uuid, p_code text, p_reward integer)
returns jsonb language plpgsql set search_path = '' as $$
declare
  d jsonb;
  referrer uuid;
  code text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_code, '')));
  bal numeric;
begin
  select u.data into d from public.users u where u.id = p_uid for update;
  if d is null then return '{"credited":false,"reason":"NO_USER"}'::jsonb; end if;
  if (d->>'referralCredited')::boolean is true then return '{"credited":false,"reason":"ALREADY"}'::jsonb; end if;
  select u.id into referrer from public.users u where u.data->>'referralCode' = code limit 1;
  if referrer is null or referrer = p_uid then
    update public.users set data = data || '{"referralCredited":true}'::jsonb where id = p_uid;
    return pg_catalog.jsonb_build_object('credited', false,
      'reason', case when referrer is null then 'NOT_FOUND' else 'SELF' end);
  end if;
  update public.users set data = data || pg_catalog.jsonb_build_object('referredBy', code, 'referralCredited', true)
   where id = p_uid;
  bal := public.lb_add_tokens(p_uid, p_reward);
  perform public.lb_add_tokens(referrer, p_reward);
  update public.users set data = data || pg_catalog.jsonb_build_object(
      'referralCount', coalesce((data->>'referralCount')::numeric, 0) + 1)
   where id = referrer;
  return pg_catalog.jsonb_build_object('credited', true, 'balance', bal);
end $$;

-- ---------------------------------------------------------------- function grants

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.lb_leaderboard(), public.lb_username_taken(text),
  public.lb_join_organization(text, text), public.lb_join_classroom(text, text, text),
  public.lb_classroom_leaderboard(text) to authenticated;
grant execute on function public.lb_spend_tokens(uuid, integer), public.lb_add_tokens(uuid, integer),
  public.lb_record_payment(text, uuid, text, integer, bigint, text, text),
  public.lb_credit_referral(uuid, text, integer) to service_role;
-- Trigger and helper functions run inside the statements above; triggers don't need EXECUTE.
grant execute on function public.lb_now_iso(), public.lb_session_time(jsonb), public.lb_session_minutes(jsonb),
  public.lb_protected_keys(), public.lb_user_defaults(uuid) to authenticated, service_role;

commit;
