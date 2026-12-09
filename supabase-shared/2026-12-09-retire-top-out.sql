-- Retire Top Out (the user asked, 2026-12-09: they no longer coach the Adult Team and don't want to keep the app up).
-- Drops every team_* table and function, so ALL Top Out data goes for good (the nightly backups keep a copy for
-- 60 days). Deletes the logins only Top Out used. Rewrites the shared pieces that read team_staff, so Sit Start's
-- sign-up gate and name sync keep working: login_in_other_app(), person_in_other_app(), person_pull(), person_push().
-- Push the vsapps-backup change first: its nightly check looks for team_members and fails once it is gone.
-- Run in two steps: SQL Editor → New query → paste Step 1 alone → Run (it only lists). Check the list, then a new
-- query with Step 2 → Run. (schema.sql files already match this for a fresh project.)

-- Step 1 ----------------------------------------------------------------------
-- Logins only Top Out used: a Top Out staff email that no other app knows. Step 2 deletes exactly these.
select u.email, u.created_at, u.last_sign_in_at
from auth.users u
where exists (select 1 from public.team_staff t where t.email = lower(u.email))
  and not exists (select 1 from public.staff s where s.email = lower(u.email))
  and not exists (select 1 from public.students st where st.email = lower(u.email) or st.user_id = u.id)
  and not exists (select 1 from public.fire_owner f where f.email = lower(u.email))
  and not exists (select 1 from public.xmas_owner x where x.email = lower(u.email))
  and not exists (select 1 from public.pt_owner p where p.email = lower(u.email))
order by u.email;

-- Step 2 ----------------------------------------------------------------------
begin;

-- 1. The Top Out-only logins (same rule as Step 1). Must come before team_staff is dropped.
delete from auth.users u
where exists (select 1 from public.team_staff t where t.email = lower(u.email))
  and not exists (select 1 from public.staff s where s.email = lower(u.email))
  and not exists (select 1 from public.students st where st.email = lower(u.email) or st.user_id = u.id)
  and not exists (select 1 from public.fire_owner f where f.email = lower(u.email))
  and not exists (select 1 from public.xmas_owner x where x.email = lower(u.email))
  and not exists (select 1 from public.pt_owner p where p.email = lower(u.email));

-- 2. Shared functions, without team_staff. A SQL function's body isn't a tracked dependency, so dropping the table
-- alone would leave these failing at run time (and Sit Start's sign-up gate with them).
create or replace function public.login_in_other_app(p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.fire_owner where email = lower(trim(p_email)))
      or exists (select 1 from public.xmas_owner where email = lower(trim(p_email)))
      or exists (select 1 from public.pt_owner where email = lower(trim(p_email)));
$$;

-- No other app keeps names now: back to Sit Start's empty version.
create or replace function public.person_in_other_app(p_email text)
returns table (first_name text, last_name text, pronouns text)
language sql stable security definer set search_path = '' as $$
  select null::text, null::text, null::text where false;
$$;

-- Name sync stays between Sit Start's staff and students rows with the same email.
create or replace function public.person_pull() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  src record;
begin
  if new.email is null then return new; end if;
  if tg_op = 'UPDATE' and new.email is not distinct from old.email and new.first_name <> '' then return new; end if;
  select x.first_name, x.last_name, x.pronouns into src from (
    select s.first_name, s.last_name, s.pronouns, 1 as k from public.staff s where s.email = new.email
      and not (tg_table_name = 'staff' and s.id = new.id)
    union all select st.first_name, st.last_name, st.pronouns, 2 from public.students st where st.email = new.email
      and not (tg_table_name = 'students' and st.id = new.id)
  ) x where x.first_name <> '' order by x.k limit 1;
  if found then new.first_name := src.first_name; new.last_name := src.last_name; new.pronouns := src.pronouns; end if;
  return new;
end;
$$;

create or replace function public.person_push() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email is null or new.first_name = '' then return null; end if;
  -- Only rows that differ, so the copies' own triggers stop at once.
  update public.staff set first_name = new.first_name, last_name = new.last_name, pronouns = new.pronouns
    where email = new.email and (first_name, last_name, pronouns) is distinct from (new.first_name, new.last_name, new.pronouns);
  update public.students set first_name = new.first_name, last_name = new.last_name, pronouns = new.pronouns
    where email = new.email and (first_name, last_name, pronouns) is distinct from (new.first_name, new.last_name, new.pronouns);
  return null;
end;
$$;

-- 3. Every team_* table (their triggers and policies go with them), then every team_* function. Found by name, so
-- ones added by Top Out's migrations go too.
do $$
declare
  r record;
begin
  for r in select tablename from pg_tables where schemaname = 'public' and tablename like 'team\_%' loop
    execute format('drop table public.%I cascade', r.tablename);
  end loop;
  for r in select p.oid::regprocedure as f from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname like 'team\_%' loop
    execute format('drop function %s', r.f);
  end loop;
end $$;

-- 4. Top Out's error log rows, and 'topout' out of the app list.
delete from public.app_errors where app = 'topout';
alter table public.app_errors drop constraint app_errors_app_check;
alter table public.app_errors add constraint app_errors_app_check check (app in ('sitstart', 'fire', 'christmas', 'pt'));

commit;
