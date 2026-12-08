-- LearnBot waitlist only. Do not apply to production before target and access are verified.
begin;

create table public.learnbot_waitlist (
  email text primary key,
  joined_at timestamptz not null default now(),
  source text not null default 'learnbot-homepage',
  offer text not null default 'lifetime-premium-5usd',
  constraint learnbot_waitlist_email_length check (length(email) between 3 and 254)
);

create table public.learnbot_waitlist_quota (
  singleton boolean primary key check (singleton),
  hour_bucket bigint not null,
  signup_count integer not null check (signup_count between 0 and 120)
);

insert into public.learnbot_waitlist_quota values (true, 0, 0);

alter table public.learnbot_waitlist enable row level security;
alter table public.learnbot_waitlist_quota enable row level security;
revoke all on table public.learnbot_waitlist, public.learnbot_waitlist_quota from public, anon, authenticated;
grant select, insert on table public.learnbot_waitlist to service_role;
grant select, update on table public.learnbot_waitlist_quota to service_role;

create function public.join_learnbot_waitlist(p_email text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  normalized text := pg_catalog.lower(pg_catalog.btrim(p_email));
  bucket bigint := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()) / 3600)::bigint;
  saved_bucket bigint;
  saved_count integer;
begin
  if normalized is null or length(normalized) > 254
     or normalized !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Invalid waitlist email' using errcode = '22023';
  end if;

  -- The fixed quota row serializes signup counts and concurrent duplicates.
  select q.hour_bucket, q.signup_count into strict saved_bucket, saved_count
    from public.learnbot_waitlist_quota q where q.singleton for update;
  if exists (select 1 from public.learnbot_waitlist w where w.email = normalized) then
    return true;
  end if;
  if saved_bucket = bucket and saved_count >= 120 then
    return false;
  end if;

  insert into public.learnbot_waitlist (email) values (normalized);
  update public.learnbot_waitlist_quota
     set hour_bucket = bucket, signup_count = case when saved_bucket = bucket then saved_count + 1 else 1 end
   where singleton;
  return true;
end;
$function$;

revoke execute on function public.join_learnbot_waitlist(text) from public, anon, authenticated;
grant execute on function public.join_learnbot_waitlist(text) to service_role;

commit;
