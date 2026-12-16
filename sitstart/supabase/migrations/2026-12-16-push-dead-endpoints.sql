-- Notifications kept stopping (the user asked): Google's push service answered "410 push subscription has unsubscribed"
-- for a phone, the Edge Function forgot that device, and then the phone's next load saved the same dead address again,
-- since the browser still hands it out. Now an address the push service turned down is remembered, and
-- save_push_subscription answers false for it, so the page throws it away and asks the browser for a new one.
-- Run once in Supabase: SQL Editor → New query → paste → Run.
-- (schema.sql already includes this for a fresh project.)

-- Addresses the push service said are gone. No rules: only the trigger and save_push_subscription (security definer)
-- touch it.
create table if not exists public.push_dead (
  endpoint text primary key,
  at timestamptz not null default now()
);
alter table public.push_dead enable row level security;

-- A device removed by the Edge Function (service role, after a 404 or 410) or in the SQL Editor has no signed-in
-- caller; Turn Off and Sign Out (drop_push_subscription) do, and those addresses still work.
create or replace function public.push_sub_gone() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    insert into public.push_dead (endpoint) values (old.endpoint) on conflict do nothing;
  end if;
  return old;
end;
$$;
revoke execute on function public.push_sub_gone() from public, anon, authenticated;
drop trigger if exists push_sub_gone on public.push_subscriptions;
create trigger push_sub_gone after delete on public.push_subscriptions
  for each row execute function public.push_sub_gone();

-- It used to return nothing; Postgres can't change a return type in place.
drop function if exists public.save_push_subscription(text, text, text, text);
-- This device now belongs to the signed-in person (a shared phone moves to whoever signed in last).
-- False, and nothing saved, for an address the push service already turned down: the page then makes a new one.
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_agent text default '') returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if exists (select 1 from public.push_dead where endpoint = p_endpoint) then return false; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_key, user_agent)
    values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(coalesce(p_agent, ''), 300))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth_key = excluded.auth_key,
    user_agent = excluded.user_agent;
  return true;
end;
$$;
revoke execute on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;
