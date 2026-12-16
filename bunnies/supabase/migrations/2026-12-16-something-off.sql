-- Something Off (the user asked): a note when a bunny seems off from their normal ("walking a bit rougher"),
-- with an optional area, open until it's marked Better. No daily check-ins: only the odd days get a row.
-- Also bun_bunnies.position, so the bunny cards on Home can be put in any order (the user asked).
-- Run once in Supabase: SQL Editor → New query → paste → Run.
-- (schema.sql already includes this for a fresh project.)

begin;

-- The bunnies' order on Home (lowest first; ties by name).
alter table public.bun_bunnies add column if not exists position int not null default 0;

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

alter table public.bun_notices enable row level security;
grant select, insert, update, delete on public.bun_notices to authenticated;
create policy "owner" on public.bun_notices for all to authenticated
  using ((select public.bun_is_owner())) with check ((select public.bun_is_owner()));

commit;
