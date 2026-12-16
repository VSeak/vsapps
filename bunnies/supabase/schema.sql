-- The Bunny Warren: tables, access rules and the shared-login hook.
-- Same Supabase project as the other apps: the same logins (auth.users), separate tables (all named bun_*).
-- Only one login gets in: the email in bun_owner. Every other login signs in and sees no rows.
-- Run once, after the other apps' schemas (this one replaces login_in_other_app() and must be the last):
-- SQL Editor → New query → paste all of this → change the email in step 5 to yours → Run.

begin;

-- 1. Tables ------------------------------------------------------------------

-- The one login that may use The Bunny Warren. Set here in the SQL Editor; the app never changes it.
create table public.bun_owner (
  id boolean primary key default true check (id),   -- at most one row
  email text not null unique check (email = lower(email))
);

-- The bunnies. Names live here, not in the page, because the site's code is public.
-- gone_on: the day they passed. They stay, with their history, and drop off Home.
create table public.bun_bunnies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 30),
  born date,
  notes text not null default '' check (length(notes) <= 2000),
  gone_on date,
  position int not null default 0,   -- their order on Home (lowest first; ties by name)
  created_at timestamptz not null default now()
);
create unique index bun_bunnies_name on public.bun_bunnies (lower(trim(name)));

-- Weigh-ins, in grams (the page shows lb or kg).
create table public.bun_weights (
  id uuid primary key default gen_random_uuid(),
  bunny_id uuid not null references public.bun_bunnies (id) on delete cascade,
  on_date date not null,
  grams int not null check (grams between 100 and 15000),
  note text not null default '' check (length(note) <= 500),
  created_at timestamptz not null default now()
);
create index bun_weights_bunny on public.bun_weights (bunny_id, on_date desc);

-- A medicine a bunny is on (or was: stopped_on set). Its doses are in bun_doses.
create table public.bun_meds (
  id uuid primary key default gen_random_uuid(),
  bunny_id uuid not null references public.bun_bunnies (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  reason text not null default '' check (length(reason) <= 200),
  started_on date not null,
  stopped_on date check (stopped_on is null or stopped_on >= started_on),
  notes text not null default '' check (length(notes) <= 2000),
  created_at timestamptz not null default now()
);
create index bun_meds_bunny on public.bun_meds (bunny_id);

-- What the vet wants given, from a date on. A new dose adds a row, so the newest row is the current dose
-- and the rest are its history. amount and how_often are text, as the vet wrote them ("0.4 ml", "half a tablet").
create table public.bun_doses (
  id uuid primary key default gen_random_uuid(),
  med_id uuid not null references public.bun_meds (id) on delete cascade,
  from_date date not null,
  amount text not null check (length(trim(amount)) between 1 and 60),
  how_often text not null default '' check (length(how_often) <= 60),
  note text not null default '' check (length(note) <= 500),
  created_at timestamptz not null default now()
);
create index bun_doses_med on public.bun_doses (med_id, from_date desc);

-- Vet visits. A visit with both bunnies is one row each (the page saves them together).
create table public.bun_visits (
  id uuid primary key default gen_random_uuid(),
  bunny_id uuid not null references public.bun_bunnies (id) on delete cascade,
  on_date date not null,
  vet text not null default '' check (length(vet) <= 80),
  reason text not null default '' check (length(reason) <= 200),
  notes text not null default '' check (length(notes) <= 4000),
  created_at timestamptz not null default now()
);
create index bun_visits_bunny on public.bun_visits (bunny_id, on_date desc);

-- Something Off: a note when a bunny seems off from their normal ("walking a bit rougher"). Open until better_on is set.
create table public.bun_notices (
  id uuid primary key default gen_random_uuid(),
  bunny_id uuid not null references public.bun_bunnies (id) on delete cascade,
  on_date date not null,
  what text not null check (length(trim(what)) between 1 and 120),
  area text not null default '' check (area in ('', 'moving', 'eating', 'poops', 'eyes', 'teeth', 'skin', 'behavior', 'other')),
  notes text not null default '' check (length(notes) <= 4000),
  better_on date check (better_on is null or better_on >= on_date),   -- null = still watching it
  created_at timestamptz not null default now()
);
create index bun_notices_bunny on public.bun_notices (bunny_id, on_date desc);

-- 2. Access ------------------------------------------------------------------

create function public.bun_is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bun_owner where email = lower(auth.jwt() ->> 'email'));
$$;
revoke execute on function public.bun_is_owner() from public, anon;

alter table public.bun_owner enable row level security;
alter table public.bun_bunnies enable row level security;
alter table public.bun_weights enable row level security;
alter table public.bun_meds enable row level security;
alter table public.bun_doses enable row level security;
alter table public.bun_visits enable row level security;
alter table public.bun_notices enable row level security;

grant select on public.bun_owner to authenticated;
grant select, insert, update, delete on public.bun_bunnies, public.bun_weights, public.bun_meds, public.bun_doses, public.bun_visits, public.bun_notices to authenticated;

-- The app reads bun_owner only to know whether you're in. Nobody changes it from the app.
create policy "owner: read" on public.bun_owner for select to authenticated
  using (email = lower((select auth.jwt()) ->> 'email'));

create policy "owner" on public.bun_bunnies for all to authenticated
  using ((select public.bun_is_owner())) with check ((select public.bun_is_owner()));
create policy "owner" on public.bun_weights for all to authenticated
  using ((select public.bun_is_owner())) with check ((select public.bun_is_owner()));
create policy "owner" on public.bun_meds for all to authenticated
  using ((select public.bun_is_owner())) with check ((select public.bun_is_owner()));
create policy "owner" on public.bun_doses for all to authenticated
  using ((select public.bun_is_owner())) with check ((select public.bun_is_owner()));
create policy "owner" on public.bun_visits for all to authenticated
  using ((select public.bun_is_owner())) with check ((select public.bun_is_owner()));
create policy "owner" on public.bun_notices for all to authenticated
  using ((select public.bun_is_owner())) with check ((select public.bun_is_owner()));

-- 3. Shared logins -----------------------------------------------------------
-- Sit Start asks login_in_other_app() before refusing a sign-up or deleting a login. FIRE's, Kiddo Draw's and
-- PT Pal's schemas also replace it; this one checks every other app's table, so it must be the last one run.
create or replace function public.login_in_other_app(p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.fire_owner where email = lower(trim(p_email)))
      or exists (select 1 from public.xmas_owner where email = lower(trim(p_email)))
      or exists (select 1 from public.pt_owner where email = lower(trim(p_email)))
      or exists (select 1 from public.bun_owner where email = lower(trim(p_email)));
$$;
revoke execute on function public.login_in_other_app(text) from public, anon, authenticated;

-- 4. Shared error log --------------------------------------------------------
alter table public.app_errors drop constraint app_errors_app_check;
alter table public.app_errors add constraint app_errors_app_check check (app in ('sitstart', 'fire', 'christmas', 'pt', 'bunnies'));

-- 5. You ----------------------------------------------------------------------
-- Change this to the email you sign in to the other apps with (the same one as FIRE).
insert into public.bun_owner (email) values (lower('you@example.com'));

commit;
