-- Bouldering coaching site: tables, access rules and the sign-up gate.
-- Run once in Supabase: SQL Editor → New query → paste all of this → change
-- the email in step 8 to yours → Run.

-- 1. Tables ------------------------------------------------------------------

-- Staff sign in by email. Roles are separate and a person can have several:
-- coach manages students, plans, goals and notes; admin sees and edits every
-- user on the Users page (staff and students).
create table public.staff (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  first_name text not null default '',
  last_name text not null default '',
  name text generated always as (trim(first_name || ' ' || last_name)) stored,
  pronouns text not null default '' check (length(pronouns) <= 40),   -- e.g. she/her; empty = not given
  roles text[] not null default '{coach}'
    check (cardinality(roles) > 0 and roles <@ array['admin', 'coach']),
  invited_at timestamptz,
  owner boolean not null default false,   -- see section 5: nobody else can change their access
  deactivated_at timestamptz,             -- set when they leave: no roles, but the row, login and history stay
  created_at timestamptz not null default now()
);
create unique index staff_one_owner on public.staff (owner) where owner;

-- One row per student. email can wait until the coach is ready to invite them.
-- invited_at is set when an invite goes out; user_id the first time they sign in.
-- coach_id is their current coach (see section 6).
create table public.students (
  id uuid primary key default gen_random_uuid(),
  first_name text not null,
  last_name text not null default '',
  name text generated always as (trim(first_name || ' ' || last_name)) stored,
  pronouns text not null default '' check (length(pronouns) <= 40),   -- e.g. she/her; the student can change it (update_my_pronouns)
  email text unique check (email = lower(email)),
  invited_at timestamptz,
  user_id uuid unique references auth.users (id) on delete set null,
  coach_id uuid references public.staff (id) on delete set null,   -- current coach; history in student_coaches
  -- Their next training session: coaches and admins set it, the student only reads it.
  -- All four are set together (the end after the start), or none.
  next_date date,
  next_start time,
  next_end time,
  next_location text check (length(next_location) <= 200),
  -- Null while they are training; set when they finish (Inactive on the Students list).
  training_ended_at timestamptz,
  created_at timestamptz not null default now(),
  constraint next_session_whole check (
    (next_date is null and next_start is null and next_end is null and next_location is null)
    or (next_date is not null and next_start is not null and next_end > next_start
        and length(trim(next_location)) > 0))
);

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  title text not null,
  overview text not null default '',
  start_date date,
  -- true = Repeat Weekly: one week of sessions (all week 1), done every week. false = Week by Week.
  repeats boolean not null default true,
  -- Training Blocks (repeats is false): [{"name": "Strength", "weeks": 4}, ...] in order, each block's sessions done every
  -- week of the block, a session's week being its block's number. Null = Repeat Weekly or Week by Week.
  blocks jsonb check (blocks is null or (jsonb_typeof(blocks) = 'array' and jsonb_array_length(blocks) between 1 and 52)),
  active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.plans (student_id);

-- At most one current plan per student: making a plan current turns their
-- other current plan into a past plan. No current plan is fine.
create function public.one_current_plan() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.active then
    update public.plans set active = false
    where student_id = new.student_id and active and id <> new.id;
  end if;
  return new;
end;
$$;
create trigger one_current_plan before insert or update of active, student_id on public.plans
  for each row execute function public.one_current_plan();
create unique index plans_one_current on public.plans (student_id) where active;

-- exercises: [{name, sets, reps, rest, notes}]
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.plans (id) on delete cascade,
  week int not null default 1 check (week >= 1),
  position int not null default 0,
  title text not null default '',
  details text not null default '',
  exercises jsonb not null default '[]'
);
create index on public.sessions (plan_id);

create table public.notes (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  author_id uuid default auth.uid() references auth.users (id) on delete set null,   -- the note outlives the login
  from_coach boolean not null default false,
  author_name text not null default '',   -- a coach's name on their replies (stamp_note_author); empty for students
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  edited_at timestamptz                    -- stamp_note_author, when the author changes the text
);
create index on public.notes (session_id);

-- The coach marks a goal achieved (done_at = the day) or archives it.
create table public.goals (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  body text not null check (length(trim(body)) between 1 and 500),
  status text not null default 'current' check (status in ('current', 'achieved', 'archived')),
  done_at date,
  created_at timestamptz not null default now()
);
create index on public.goals (student_id);

-- Coach Notes: private notes coaches keep on a student (students can't see them).
-- session_date set = notes from that session; empty = a general note.
create table public.coach_notes (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  author_id uuid default auth.uid() references auth.users (id) on delete set null,
  author_name text not null default '',   -- stamp_coach_note, kept if the coach is removed
  session_date date,
  body text not null check (length(trim(body)) between 1 and 30000),
  created_at timestamptz not null default now(),
  edited_at timestamptz                    -- stamp_coach_note, on a change to the text or date
);
create index on public.coach_notes (student_id);

-- Session History: past sessions. The page logs a Next Session once it has ended and is updated or
-- cleared; coaches can add or delete rows by hand. One row per student, day and start time.
create table public.session_history (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  session_date date not null,
  start_time time not null,
  end_time time not null check (end_time > start_time),
  location text not null check (length(trim(location)) between 1 and 200),
  created_at timestamptz not null default now(),
  unique (student_id, session_date, start_time)
);

-- Sessions scheduled after the Next Session (which stays on the student's row, students.next_*). settle_sessions()
-- keeps the two in step: when the Next Session ends it goes to Session History and the earliest one here takes its place.
create table public.upcoming_sessions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  session_date date not null,
  start_time time not null,
  end_time time not null check (end_time > start_time),
  location text not null check (length(trim(location)) between 1 and 200),
  created_at timestamptz not null default now(),
  unique (student_id, session_date, start_time)
);

-- Coaching Sessions: what a coach plans for one of a student's scheduled sessions and the notes they take during it
-- (coaches only). While open it stays with that session (the page keeps the date, times and place in step until that
-- time has passed). Submitting it (submit_coaching_session) puts its notes into one Coach Note for that day, logs the session
-- in Session History and makes it a past coaching session, read only for good. At most one open per student, day and start time.
-- exercises: [{id, name, sets, reps, rest, plan_notes, notes}]. plan_notes: the description copied from the plan or the
-- exercise list (the student's instructions), which the coach can change for this session; never put in the Coach Note.
-- notes: the coach's notes.
create table public.coaching_sessions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  session_date date,
  start_time time,
  end_time time,
  location text check (length(location) <= 200),
  exercises jsonb not null default '[]' check (jsonb_typeof(exercises) = 'array' and length(exercises::text) <= 60000),
  notes text not null default '' check (length(notes) <= 4000),
  submitted_at timestamptz,
  author_id uuid default auth.uid() references auth.users (id) on delete set null,
  author_name text not null default '',   -- stamp_coaching_session, kept if the coach is removed
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- The day, times and place are all set (the end after the start), or none (no next session to follow yet).
  constraint coaching_session_time check (
    (session_date is null and start_time is null and end_time is null and location is null)
    or (session_date is not null and start_time is not null and end_time > start_time and length(trim(location)) > 0)),
  constraint coaching_session_submitted check (submitted_at is null or session_date is not null)
);
create unique index coaching_sessions_one_per_session on public.coaching_sessions (student_id, session_date, start_time)
  where submitted_at is null;
create index on public.coaching_sessions (student_id);

-- The master exercise list: defaults a plan copies when the coach picks an
-- exercise. Plans keep their own copy, so editing either never changes the other.
-- name_key makes names unique ignoring case and spaces at the ends.
-- purposes (Mobility, Injury Prevention, ...) are for coaches to search by. Plans
-- don't copy them, so students never see them.
create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 200),
  name_key text generated always as (lower(trim(name))) stored unique,
  sets text not null default '',
  reps text not null default '',
  rest text not null default '',
  notes text not null default '',
  purposes text[] not null default '{}' check (cardinality(purposes) <= 12),
  -- The fields students fill in when they log it (Training Log). Plans copy it into each exercise as "track".
  -- log_fields keys (the standard ones are weight, edge, time, grip, sets, reps, grade, attempts, sent).
  track text[] not null default '{}' check (cardinality(track) <= 30),
  created_at timestamptz not null default now()
);

-- The purposes to pick from, added, renamed and deleted on the Master Exercise List.
-- Renaming one renames it on every exercise; deleting one takes it off every exercise.
create table public.exercise_purposes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 40),
  name_key text generated always as (lower(trim(name))) stored unique,
  created_at timestamptz not null default now()
);
insert into public.exercise_purposes (name) values ('Mobility'), ('Injury Prevention'), ('Strength Training'),
  ('Finger Strength'), ('Power'), ('Core'), ('Endurance'), ('Technique'), ('Warm-Up'), ('Recovery');

-- Training Log: what a student did for an exercise in their plan, one row per exercise a day. Keyed by the
-- exercise's name (exercise_key = lower(trim(name))), so its history follows it from plan to plan.
-- vals: the logged values, e.g. {"weight": 40, "unit": "lb", "edge": 20, "time": 10, "grip": "Half Crimp"}.
create table public.exercise_logs (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  session_id uuid references public.sessions (id) on delete set null,
  exercise_key text not null check (length(exercise_key) between 1 and 200),
  exercise_name text not null check (length(trim(exercise_name)) between 1 and 200),
  logged_on date not null,
  vals jsonb not null default '{}' check (jsonb_typeof(vals) = 'object' and length(vals::text) <= 2000),
  notes text not null default '' check (length(notes) <= 2000),
  created_at timestamptz not null default now(),
  unique (student_id, exercise_key, logged_on)
);

-- Log fields (the Log Fields card on Exercises & Drills): the standard ones (kind 'standard', key = the field the Log
-- sheet knows, which works them) and coaches' own: a number (with an optional unit) or a pick from a few choices.
-- Exercises, plans and logs use its key, so renaming keeps the history. Names are unique ignoring case (label_key).
create table public.log_fields (
  id uuid primary key default gen_random_uuid(),
  key text not null unique default ('c' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  label text not null check (length(trim(label)) between 1 and 30),
  label_key text generated always as (lower(trim(label))) stored unique,
  kind text not null constraint log_fields_kind_check check (kind in ('number', 'pick', 'standard')),
  unit text not null default '' check (length(unit) <= 20),
  opts text[] not null default '{}' check (cardinality(opts) <= 12),
  created_at timestamptz not null default now(),
  constraint log_fields_pick_opts check (kind <> 'pick' or cardinality(opts) >= 2),
  constraint log_fields_standard_key check (kind <> 'standard'
    or key in ('weight', 'time', 'duration', 'sets', 'reps', 'grade', 'attempts', 'problems', 'edge', 'angle', 'grip', 'hand', 'sent', 'effort'))
);
insert into public.log_fields (key, label, kind, opts) values
  ('weight', 'Added Weight', 'standard', '{}'), ('time', 'Time', 'standard', '{}'), ('sets', 'Sets Done', 'standard', '{}'),
  ('reps', 'Reps', 'standard', '{}'), ('grade', 'Grade', 'standard', '{}'), ('attempts', 'Attempts', 'standard', '{}'),
  ('edge', 'Edge', 'standard', '{}'), ('grip', 'Grip', 'standard', '{Half Crimp,Open Hand,Full Crimp,3 Finger Drag,Pinch,Sloper,Pocket}'),
  ('sent', 'Sent', 'standard', '{}'), ('duration', 'Duration', 'standard', '{}'), ('problems', 'Problems', 'standard', '{}'),
  ('angle', 'Board Angle', 'standard', '{}'), ('hand', 'Hand', 'standard', '{}'), ('effort', 'Effort', 'standard', '{}');

create function public.sync_exercise_purpose() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update public.exercises set purposes = array_remove(purposes, old.name) where old.name = any(purposes);
    return old;
  end if;
  if new.name <> old.name then
    update public.exercises set purposes = array_replace(purposes, old.name, new.name) where old.name = any(purposes);
  end if;
  return new;
end;
$$;
create trigger sync_exercise_purpose after update of name or delete on public.exercise_purposes
  for each row execute function public.sync_exercise_purpose();

-- A log field's key and kind never change (logs keep values under the key); deleting one takes it off every exercise.
create function public.sync_log_field() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update public.exercises set track = array_remove(track, old.key) where old.key = any(track);
    return old;
  end if;
  new.key := old.key;
  new.kind := old.kind;
  return new;
end;
$$;
create trigger keep_log_field_key before update on public.log_fields
  for each row execute function public.sync_log_field();
create trigger sync_log_field after delete on public.log_fields
  for each row execute function public.sync_log_field();

-- 2. Helpers (security definer so the rules below don't loop on themselves) --

-- The signed-in person's staff roles, e.g. {admin,coach}, or null for a student.
-- Deactivated staff (staff.deactivated_at) get no roles here or from is_coach() and is_admin().
create function public.my_roles() returns text[]
language sql stable security definer set search_path = '' as $$
  select roles from public.staff where email = lower(auth.jwt() ->> 'email') and deactivated_at is null;
$$;

create function public.is_coach() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.staff where email = lower(auth.jwt() ->> 'email') and 'coach' = any (roles) and deactivated_at is null
  );
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.staff where email = lower(auth.jwt() ->> 'email') and 'admin' = any (roles) and deactivated_at is null
  );
$$;

create function public.my_student_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.students where user_id = auth.uid();
$$;

create function public.owns_plan(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.plans
    where id = p and student_id = public.my_student_id()
  );
$$;

create function public.owns_session(s uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.sessions ss
    join public.plans p on p.id = ss.plan_id
    where ss.id = s and p.student_id = public.my_student_id()
  );
$$;

-- True when s is one of the signed-in student's sessions and has an exercise named k, so students only log their plans' exercises.
create function public.my_session_has(s uuid, k text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.sessions ss
    join public.plans p on p.id = ss.plan_id
    cross join lateral jsonb_array_elements(ss.exercises) e
    where ss.id = s and p.student_id = public.my_student_id() and lower(trim(e ->> 'name')) = k
  );
$$;

create function public.my_staff_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.staff where email = lower(auth.jwt() ->> 'email');
$$;

-- A staff member can also be a student. True when the student is the signed-in person (their claimed login,
-- or their email before they claim it): nobody coaches themselves or sees Coach Notes about themselves.
create function public.is_self(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.students
    where id = p and (user_id = auth.uid() or email = lower(auth.jwt() ->> 'email'))
  );
$$;

-- True when the signed-in coach is this student's coach right now: the only coach who reads or changes them.
-- Never for themselves. Students with no coach, other coaches' and inactive students are for admins only.
create function public.can_coach(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_coach() and exists (
    select 1 from public.students where id = p and coach_id = public.my_staff_id()
  ) and not public.is_self(p);
$$;

create function public.can_coach_plan(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.can_coach((select student_id from public.plans where id = p));
$$;

create function public.can_coach_session(s uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.can_coach_plan((select plan_id from public.sessions where id = s));
$$;

-- Other vsapps apps share this project's logins (FIRE, Kiddo Draw, PT Pal). Their schema replaces this to say whether
-- an email is one of theirs, so the sign-up gate lets it in and Sit Start never deletes or signs out that login.
create function public.login_in_other_app(p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select false;
$$;

-- Another app's staff row for this email (name and pronouns), so Add User can fill them in. Empty: no other app keeps
-- names since Top Out was retired (supabase-shared/2026-12-09-retire-top-out.sql). Kept so one could again.
create function public.person_in_other_app(p_email text)
returns table (first_name text, last_name text, pronouns text)
language sql stable security definer set search_path = '' as $$
  select null::text, null::text, null::text where false;
$$;

-- One person, one name: staff and students rows with the same email share their first name, last name and pronouns.
-- A row that newly gets an email someone already has, or one saved with no first name, takes the name and pronouns
-- the other has. After that, changing them on either row copies them to the other (the last save wins).
create function public.person_pull() returns trigger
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

create function public.person_push() returns trigger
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

create trigger person_pull before insert or update of email, first_name on public.staff
  for each row execute function public.person_pull();
create trigger person_pull before insert or update of email, first_name on public.students
  for each row execute function public.person_pull();
create trigger person_push after insert or update of email, first_name, last_name, pronouns on public.staff
  for each row execute function public.person_push();
create trigger person_push after insert or update of email, first_name, last_name, pronouns on public.students
  for each row execute function public.person_push();
revoke execute on function public.person_pull(), public.person_push() from public, anon, authenticated;

-- Add User (staff), admins only: the name and pronouns another app already has for this email (null if none), and
-- whether its login already has a password. Then the invite is skipped: they sign in with the password they have.
create function public.staff_lookup(p_email text)
returns table (first_name text, last_name text, pronouns text, has_password boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then return; end if;
  return query
  select o.first_name, o.last_name, o.pronouns,
    exists (select 1 from auth.users u where lower(u.email) = lower(trim(p_email)) and coalesce(u.encrypted_password, '') <> '')
  from (select 1) x left join lateral (select * from public.person_in_other_app(p_email) limit 1) o on true;
end;
$$;

-- A student's invite, or a staff member's: whether their login already has a password (e.g. they already use another app here).
-- Then the page skips the email and just marks them invited, so they sign in with the password they have.
-- Coaches and admins only, and only for an email on the student or staff list.
create function public.login_has_password(p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (public.is_coach() or public.is_admin())
    and (exists (select 1 from public.students where email = lower(trim(p_email)))
         or exists (select 1 from public.staff where email = lower(trim(p_email))))
    and exists (select 1 from auth.users u where lower(u.email) = lower(trim(p_email)) and coalesce(u.encrypted_password, '') <> '');
$$;

-- Called by the site after sign-in: links the account to its student row.
create function public.claim_student() returns void
language sql volatile security definer set search_path = '' as $$
  update public.students set user_id = auth.uid()
  where email = lower(auth.jwt() ->> 'email')
    and user_id is null
    and auth.uid() is not null
    and not exists (select 1 from public.students where user_id = auth.uid());
$$;

-- A signed-in student changes their own pronouns (nothing else on their row: coaches and admins keep their name,
-- so the coach always knows who they are).
create function public.update_my_pronouns(p_pronouns text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.students set pronouns = trim(coalesce(p_pronouns, ''))
  where user_id = auth.uid() and auth.uid() is not null;
  if not found then raise exception 'Only a signed-in student can change their pronouns here.'; end if;
end;
$$;

-- Called by the coach's Delete Student button: removes the student and their
-- login (never a coach's), so re-adding the same email starts fresh.
-- Only once their coaching has ended (End Coaching is the way to archive someone),
-- or before they were ever invited (nothing of theirs to keep yet).
create function public.delete_student(p_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  s public.students;
begin
  if not (public.is_admin() or public.can_coach(p_id)) then
    raise exception 'Only an admin or their coach can delete a student.';
  end if;
  if exists (select 1 from public.students where id = p_id and training_ended_at is null
      and (invited_at is not null or user_id is not null)) then
    raise exception 'End their coaching before deleting them.';
  end if;
  delete from public.students where id = p_id returning * into s;
  if s.id is null then return; end if;
  -- Their login: the claimed one, or one made by an invite they never opened.
  delete from auth.users u
  where (u.id = s.user_id or (s.email is not null and lower(u.email) = s.email))
    and not exists (select 1 from public.staff a where a.email = lower(u.email))
    and not public.login_in_other_app(u.email);
end;
$$;

-- Emails sign off with the sender's first name ({{ .Data.sent_by }}). Supabase ignores a link's data for a login
-- that already exists, so the page stamps it here before each send. The name comes from the caller's staff row.
create function public.stamp_sender(p_email text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  sender text;
begin
  select first_name into sender from public.staff where email = lower(auth.jwt() ->> 'email')
    and ('coach' = any (roles) or 'admin' = any (roles)) and deactivated_at is null;
  if sender is null then raise exception 'Only a coach or an admin can send sign-in links.'; end if;
  -- A normal sign-in link clears email_changed_to (prepare_email_change), so it gets the usual wording again.
  -- topout and staff switch the shared email templates back to Sit Start wording (topout is left over from Top Out, retired 2026-12-09).
  update auth.users set raw_user_meta_data = (coalesce(raw_user_meta_data, '{}'::jsonb) - 'email_changed_to')
    || jsonb_build_object('sent_by', sender, 'topout', false,
         'staff', exists (select 1 from public.staff where email = lower(trim(p_email))))
  where lower(email) = lower(trim(p_email));
end;
$$;

-- A coach's reply is signed with their name. Students can't read staff, so it is kept on the note, taken from
-- the poster's own staff row (nobody can post as someone else) and fixed after that. An edit (by the author only)
-- keeps the note's session, author, side and time, and sets edited_at when the text changes.
create function public.stamp_note_author() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.author_name := old.author_name;
    new.author_id := old.author_id;
    new.from_coach := old.from_coach;
    new.session_id := old.session_id;
    new.created_at := old.created_at;
    new.edited_at := case when new.body is distinct from old.body then now() else old.edited_at end;
  elsif new.from_coach then
    new.author_name := coalesce((select nullif(name, '') from public.staff where email = lower(auth.jwt() ->> 'email')), '');
  else
    new.author_name := '';
  end if;
  return new;
end;
$$;
create trigger stamp_note_author before insert or update on public.notes
  for each row execute function public.stamp_note_author();

-- A coach note keeps who wrote it and when (nobody can change those), and when it was last edited.
create function public.stamp_coach_note() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.author_id := old.author_id;
    new.author_name := old.author_name;
    new.created_at := old.created_at;
    if (new.body, new.session_date) is distinct from (old.body, old.session_date) then new.edited_at := now(); end if;
  else
    new.author_id := auth.uid();
    new.author_name := coalesce((select name from public.staff where email = lower(auth.jwt() ->> 'email')), '');
    new.edited_at := null;
  end if;
  return new;
end;
$$;
create trigger stamp_coach_note before insert or update on public.coach_notes
  for each row execute function public.stamp_coach_note();

-- A coaching session keeps who made it (nobody can change that); a submitted one never changes.
create function public.stamp_coaching_session() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.submitted_at is not null then raise exception 'A submitted coaching session can''t be changed.'; end if;
    new.student_id := old.student_id;
    new.author_id := old.author_id;
    new.author_name := old.author_name;
    new.created_at := old.created_at;
  else
    new.author_id := auth.uid();
    new.author_name := coalesce((select name from public.staff where email = lower(auth.jwt() ->> 'email')), '');
    new.submitted_at := null;
    new.created_at := now();
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger stamp_coaching_session before insert or update on public.coaching_sessions
  for each row execute function public.stamp_coaching_session();

-- 3. Access rules -------------------------------------------------------------
-- Every coach can read every student, plan, session, note and goal. Only a student's current coach (or any
-- coach, for a student with no coach: can_coach()) changes them or replies to notes. Any coach adds Coach Notes
-- (the author or the student's coach edits them) and logs past sessions. Nobody coaches themselves.
-- Admins can read and change the staff list and students (not plans or goals).
-- A student can read their own row (and change their pronouns through
-- update_my_pronouns()), plans and sessions, read their current and
-- achieved goals (not archived ones), read notes on their sessions, and add or
-- delete their own notes.
-- Coach notes are for coaches only: students and admin-only staff can't see them.
-- So are coaching sessions; only the student's coach changes an open one, and a submitted one never changes.
-- Coaches and admins can do everything with the master exercise list. Students
-- can't see it at all. The same goes for its purposes.

alter table public.staff    enable row level security;
alter table public.students enable row level security;
alter table public.plans    enable row level security;
alter table public.sessions enable row level security;
alter table public.notes    enable row level security;
alter table public.goals    enable row level security;
alter table public.coach_notes enable row level security;
alter table public.session_history enable row level security;
alter table public.exercises enable row level security;
alter table public.exercise_purposes enable row level security;
alter table public.exercise_logs enable row level security;
alter table public.log_fields enable row level security;
alter table public.coaching_sessions enable row level security;

grant select, insert, update, delete
  on public.staff, public.students, public.plans, public.sessions, public.notes, public.goals, public.coach_notes, public.session_history,
     public.exercises, public.exercise_purposes, public.exercise_logs, public.log_fields, public.coaching_sessions
  to authenticated;

-- Helpers that don't depend on the row are wrapped in (select ...), so Postgres runs them once per query instead of
-- once per row. Calls that take a column, like can_coach(student_id), have to run per row.
-- A coach reads and changes only the students they coach right now (can_coach); admins read everything but change
-- only students' rows and sessions (migration 2026-12-09-own-students-only.sql). Messages stay private (section 3b).
create policy "admin: everything" on public.staff for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "staff: own row" on public.staff for select to authenticated
  using (email = (select lower(auth.jwt() ->> 'email')));

-- Read on the row's own column, not can_coach(id): a just-added student (insert … returning) isn't visible to a
-- function yet. Nobody can be their own coach (check_student_coach). End Coaching goes through end_coaching().
create policy "coach: read own" on public.students for select to authenticated
  using ((select public.is_coach()) and coach_id = (select public.my_staff_id()));
create policy "coach: add" on public.students for insert to authenticated with check ((select public.is_coach()));
create policy "coach: change own" on public.students for update to authenticated
  using (public.can_coach(id))
  with check ((select public.is_coach()) and coach_id = (select public.my_staff_id()));
create policy "coach: delete own" on public.students for delete to authenticated using (public.can_coach(id));
create policy "admin: students" on public.students for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "student: own row" on public.students for select to authenticated
  using (user_id = (select auth.uid()));

create policy "coach: read" on public.plans for select to authenticated using (public.can_coach(student_id));
create policy "admin: read" on public.plans for select to authenticated using ((select public.is_admin()));
create policy "coach: add" on public.plans for insert to authenticated with check (public.can_coach(student_id));
create policy "coach: change" on public.plans for update to authenticated
  using (public.can_coach(student_id)) with check (public.can_coach(student_id));
create policy "coach: delete" on public.plans for delete to authenticated using (public.can_coach(student_id));
create policy "student: own plans" on public.plans for select to authenticated
  using (student_id = (select public.my_student_id()));

create policy "coach: read" on public.sessions for select to authenticated using (public.can_coach_plan(plan_id));
create policy "admin: read" on public.sessions for select to authenticated using ((select public.is_admin()));
create policy "coach: add" on public.sessions for insert to authenticated with check (public.can_coach_plan(plan_id));
create policy "coach: change" on public.sessions for update to authenticated
  using (public.can_coach_plan(plan_id)) with check (public.can_coach_plan(plan_id));
create policy "coach: delete" on public.sessions for delete to authenticated using (public.can_coach_plan(plan_id));
create policy "student: own sessions" on public.sessions for select to authenticated
  using (public.owns_plan(plan_id));

create policy "coach: read" on public.notes for select to authenticated using (public.can_coach_session(session_id));
create policy "admin: read" on public.notes for select to authenticated using ((select public.is_admin()));
create policy "coach: reply" on public.notes for insert to authenticated
  with check (from_coach and author_id = (select auth.uid()) and public.can_coach_session(session_id));
create policy "coach: delete" on public.notes for delete to authenticated using (public.can_coach_session(session_id));
create policy "student: read notes" on public.notes for select to authenticated
  using (public.owns_session(session_id));
create policy "student: add notes" on public.notes for insert to authenticated
  with check (author_id = (select auth.uid()) and not from_coach and public.owns_session(session_id));
create policy "author: edit own notes" on public.notes for update to authenticated
  using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()));
create policy "student: delete own notes" on public.notes for delete to authenticated
  using (author_id = (select auth.uid()) and not from_coach);

create policy "coach: read" on public.goals for select to authenticated using (public.can_coach(student_id));
create policy "admin: read" on public.goals for select to authenticated using ((select public.is_admin()));
create policy "coach: add" on public.goals for insert to authenticated with check (public.can_coach(student_id));
create policy "coach: change" on public.goals for update to authenticated
  using (public.can_coach(student_id)) with check (public.can_coach(student_id));
create policy "coach: delete" on public.goals for delete to authenticated using (public.can_coach(student_id));
create policy "student: own goals" on public.goals for select to authenticated
  using (student_id = (select public.my_student_id()) and status <> 'archived');

-- Coach Notes: the student's coach reads, adds, edits and deletes them (an earlier coach's too); admins read them.
-- Never about yourself (can_coach and the admin rule both check).
create policy "coach: read" on public.coach_notes for select to authenticated using (public.can_coach(student_id));
create policy "coach: add" on public.coach_notes for insert to authenticated with check (public.can_coach(student_id));
create policy "coach: change" on public.coach_notes for update to authenticated
  using (public.can_coach(student_id)) with check (public.can_coach(student_id));
create policy "coach: delete" on public.coach_notes for delete to authenticated using (public.can_coach(student_id));
create policy "admin: read" on public.coach_notes for select to authenticated
  using ((select public.is_admin()) and not public.is_self(student_id));

create policy "staff: read" on public.session_history for select to authenticated
  using ((select public.is_admin()) or public.can_coach(student_id));
create policy "staff: add" on public.session_history for insert to authenticated
  with check ((select public.is_admin()) or public.can_coach(student_id));
create policy "staff: change" on public.session_history for update to authenticated
  using ((select public.is_admin()) or public.can_coach(student_id)) with check ((select public.is_admin()) or public.can_coach(student_id));
create policy "staff: delete" on public.session_history for delete to authenticated
  using ((select public.is_admin()) or public.can_coach(student_id));
create policy "student: own history" on public.session_history for select to authenticated
  using (student_id = (select public.my_student_id()));

-- Like the Next Session: staff read them, the student's coach or an admin changes them, the student reads their own.
alter table public.upcoming_sessions enable row level security;
grant select, insert, update, delete on public.upcoming_sessions to authenticated;
create policy "staff: read" on public.upcoming_sessions for select to authenticated
  using ((select public.is_admin()) or public.can_coach(student_id));
create policy "staff: add" on public.upcoming_sessions for insert to authenticated
  with check ((select public.is_admin()) or public.can_coach(student_id));
create policy "staff: change" on public.upcoming_sessions for update to authenticated
  using ((select public.is_admin()) or public.can_coach(student_id)) with check ((select public.is_admin()) or public.can_coach(student_id));
create policy "staff: delete" on public.upcoming_sessions for delete to authenticated
  using ((select public.is_admin()) or public.can_coach(student_id));
create policy "student: own upcoming" on public.upcoming_sessions for select to authenticated
  using (student_id = (select public.my_student_id()));

create policy "staff: everything" on public.exercises for all to authenticated
  using ((select public.is_coach()) or (select public.is_admin())) with check ((select public.is_coach()) or (select public.is_admin()));
create policy "staff: everything" on public.exercise_purposes for all to authenticated
  using ((select public.is_coach()) or (select public.is_admin())) with check ((select public.is_coach()) or (select public.is_admin()));

-- Log fields: everyone signed in reads them (students need them to log); coaches and admins change them.
create policy "everyone: read" on public.log_fields for select to authenticated using (true);
create policy "staff: change" on public.log_fields for insert to authenticated
  with check ((select public.is_coach()) or (select public.is_admin()));
create policy "staff: update" on public.log_fields for update to authenticated
  using ((select public.is_coach()) or (select public.is_admin())) with check ((select public.is_coach()) or (select public.is_admin()));
create policy "staff: delete" on public.log_fields for delete to authenticated
  using ((select public.is_coach()) or (select public.is_admin()));

-- Training Log: only the student adds, changes or deletes their logs; their coach and admins read them (like plans).
create policy "student: own logs" on public.exercise_logs for select to authenticated
  using (student_id = (select public.my_student_id()));
create policy "student: add" on public.exercise_logs for insert to authenticated
  with check (student_id = (select public.my_student_id()) and public.my_session_has(session_id, exercise_key));
create policy "student: change" on public.exercise_logs for update to authenticated
  using (student_id = (select public.my_student_id()))
  with check (student_id = (select public.my_student_id()) and (session_id is null or public.my_session_has(session_id, exercise_key)));
create policy "student: delete" on public.exercise_logs for delete to authenticated
  using (student_id = (select public.my_student_id()));
create policy "coach: read" on public.exercise_logs for select to authenticated using (public.can_coach(student_id));
create policy "admin: read" on public.exercise_logs for select to authenticated using ((select public.is_admin()));

-- Coaching Sessions: the student's coach reads them and adds, changes or deletes an open one; admins read them
-- (not about themselves).
create policy "coach: read" on public.coaching_sessions for select to authenticated using (public.can_coach(student_id));
create policy "admin: read" on public.coaching_sessions for select to authenticated
  using ((select public.is_admin()) and not public.is_self(student_id));
create policy "coach: add" on public.coaching_sessions for insert to authenticated
  with check (public.can_coach(student_id) and submitted_at is null);
create policy "coach: change" on public.coaching_sessions for update to authenticated
  using (public.can_coach(student_id) and submitted_at is null) with check (public.can_coach(student_id));
create policy "coach: delete" on public.coaching_sessions for delete to authenticated
  using (public.can_coach(student_id) and submitted_at is null);

-- 3b. Messages and push notifications -----------------------------------------
-- Messages: texting between a student and their coach (apart from plan notes, which stay on a session). One thread
-- per student and coach (coach_id), for privacy: a new coach starts empty and never sees an earlier coach's thread.
-- A message is never edited; its sender can delete it. read_at is when the other side first saw it.
-- Push notifications: each device that turned them on has a push_subscriptions row, and the message-push Edge Function
-- (supabase/functions/message-push) sends to them. SETUP.md has the steps.

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  coach_id uuid references public.staff (id) on delete set null,   -- whose thread: the student's coach when it was sent (stamp_message)
  author_id uuid default auth.uid() references auth.users (id) on delete set null,   -- the message outlives the login
  from_coach boolean not null default false,
  author_name text not null default '',   -- a coach's name on their messages (stamp_message); empty for students
  body text not null check (length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now(),
  read_at timestamptz,                     -- mark_messages_read, by the other side
  pushed_at timestamptz,                   -- push_targets, so a message is pushed once
  reactions jsonb not null default '{}',   -- each person's one emoji: { "<login id>": "👍" } (react_to_message)
  reply_to uuid references public.messages (id) on delete set null   -- the message a reply answers
);
create index on public.messages (student_id, created_at);
create index on public.messages (student_id, coach_id, created_at);

-- Who sent it, when and in whose thread come from the server (nobody can post as someone else). A coach's message is
-- signed with their name, since students can't read staff. It goes in the thread of the student's coach right now:
-- only that coach sends on the coach side, and a student with no coach can't send or be sent to.
create function public.stamp_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.author_id := auth.uid();
  new.created_at := now();
  new.read_at := null;
  new.pushed_at := null;
  new.reactions := '{}';
  new.coach_id := (select coach_id from public.students where id = new.student_id);
  if new.from_coach then
    if new.coach_id is null or new.coach_id is distinct from public.my_staff_id() then
      raise exception 'Only this student''s coach can message them.';
    end if;
    new.author_name := coalesce((select nullif(name, '') from public.staff where email = lower(auth.jwt() ->> 'email')), '');
  else
    new.author_name := '';
    if new.coach_id is null then
      raise exception 'You don''t have a coach right now, so there is nobody to message.';
    end if;
  end if;
  -- A reply only answers a message in its own thread.
  if new.reply_to is not null and not exists
      (select 1 from public.messages where id = new.reply_to and student_id = new.student_id and coach_id = new.coach_id) then
    new.reply_to := null;
  end if;
  return new;
end;
$$;
create trigger stamp_message before insert on public.messages
  for each row execute function public.stamp_message();

-- A student reads all their own threads and sends to their current coach. A coach reads only the threads that are
-- theirs (coach_id), still after they stop coaching the student, and sends only while they are the student's coach
-- (stamp_message); other coaches and admins never see a thread. Nobody changes a message (no update rule: read_at,
-- pushed_at and reactions are set by the functions below); its sender can delete it.
alter table public.messages enable row level security;
grant select, insert, delete on public.messages to authenticated;
create policy "student: read" on public.messages for select to authenticated
  using (student_id = (select public.my_student_id()));
create policy "student: send" on public.messages for insert to authenticated
  with check (not from_coach and student_id = (select public.my_student_id()));
create policy "coach: read" on public.messages for select to authenticated
  using (coach_id = (select public.my_staff_id()) and (select public.is_coach()));
create policy "coach: send" on public.messages for insert to authenticated
  with check (from_coach and coach_id = (select public.my_staff_id()) and (select public.is_coach()));
create policy "sender: delete" on public.messages for delete to authenticated
  using (author_id = (select auth.uid()));

-- Opening a thread marks the other side's messages in it read: the student reads the coach's, the coach the
-- student's. p_coach: whose thread (null for one whose coach is gone).
create function public.mark_messages_read(p_student uuid, p_coach uuid) returns void
language sql volatile security definer set search_path = '' as $$
  update public.messages set read_at = now()
  where student_id = p_student and coach_id is not distinct from p_coach and read_at is null
    and ((from_coach and p_student = public.my_student_id())
      or (not from_coach and coach_id = public.my_staff_id() and public.is_coach()));
$$;
revoke execute on function public.mark_messages_read(uuid, uuid) from public, anon;
grant execute on function public.mark_messages_read(uuid, uuid) to authenticated;

-- A student's own threads, latest first: one per coach they have messages with, and that coach's name (students
-- can't read staff). The page shows them as tabs when there is more than one.
create function public.message_threads(p_student uuid)
returns table (coach_id uuid, coach_name text, last_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.coach_id, coalesce(max(nullif(a.name, '')), max(nullif(m.author_name, '')), ''), max(m.created_at)
  from public.messages m left join public.staff a on a.id = m.coach_id
  where m.student_id = p_student and p_student = public.my_student_id()
  group by m.coach_id
  order by 3 desc;
$$;
revoke execute on function public.message_threads(uuid) from public, anon;
grant execute on function public.message_threads(uuid) to authenticated;

-- Sets, changes or (with an empty p_emoji) removes the caller's own reaction on a message they can read, and
-- returns the message's reactions. Nothing happens for a message in someone else's thread.
create function public.react_to_message(p_message uuid, p_emoji text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if length(coalesce(p_emoji, '')) > 8 then raise exception 'Pick one emoji.'; end if;
  update public.messages m
    set reactions = case when coalesce(p_emoji, '') = '' then m.reactions - auth.uid()::text
      else m.reactions || jsonb_build_object(auth.uid()::text, p_emoji) end
    where m.id = p_message
      and (m.student_id = public.my_student_id() or (m.coach_id = public.my_staff_id() and public.is_coach()))
    returning m.reactions into r;
  return r;
end;
$$;
revoke execute on function public.react_to_message(uuid, text) from public, anon;
grant execute on function public.react_to_message(uuid, text) to authenticated;

-- The page hears about new messages as they arrive (Supabase Realtime), under the same read rules.
alter publication supabase_realtime add table public.messages;

-- One row per device that turned notifications on (the browser's push address and keys). No rules: the page saves and
-- removes its own through the two functions below, and only the Edge Function (service role) reads them.
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%' and length(endpoint) <= 2000),
  p256dh text not null check (length(p256dh) <= 200),
  auth_key text not null check (length(auth_key) <= 100),
  user_agent text not null default '',
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;

-- Addresses the push service said are gone (404 or 410), so a phone that still hands one out gets a new one instead
-- of saving the dead one again (migration 2026-12-16-push-dead-endpoints.sql). No rules: only the trigger and
-- save_push_subscription (security definer) touch it.
create table public.push_dead (
  endpoint text primary key,
  at timestamptz not null default now()
);
alter table public.push_dead enable row level security;

-- A device removed by the Edge Function (service role, after a 404 or 410) or in the SQL Editor has no signed-in
-- caller; Turn Off and Sign Out (drop_push_subscription) do, and those addresses still work.
create function public.push_sub_gone() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    insert into public.push_dead (endpoint) values (old.endpoint) on conflict do nothing;
  end if;
  return old;
end;
$$;
revoke execute on function public.push_sub_gone() from public, anon, authenticated;
create trigger push_sub_gone after delete on public.push_subscriptions
  for each row execute function public.push_sub_gone();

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

-- Turn Off, and Sign Out: this device stops getting the signed-in person's notifications.
create function public.drop_push_subscription(p_endpoint text) returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;
revoke execute on function public.drop_push_subscription(text) from public, anon;
grant execute on function public.drop_push_subscription(text) to authenticated;

-- For the message-push Edge Function only (service role): the devices to notify about a message, with what the
-- notification says and where it opens. A coach's message goes to the student; a student's goes to their coach.
-- p_caller must be the sender, and a message is handed out once (pushed_at), so nobody can make it ring twice.
-- Nobody for a message that is already read (the function waits a moment first): they are looking at it.
create function public.push_targets(p_message uuid, p_caller uuid)
returns table (endpoint text, p256dh text, auth_key text, title text, body text, path text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  m public.messages;
  s public.students;
  who uuid;
  is_staff boolean;
begin
  update public.messages x set pushed_at = now()
    where x.id = p_message and x.author_id = p_caller and x.pushed_at is null and x.read_at is null returning x.* into m;
  if m.id is null then return; end if;
  select * into s from public.students st where st.id = m.student_id;
  if m.from_coach then
    who := s.user_id;
    -- Staff who are also students open their own thread under My Training.
    is_staff := exists (select 1 from public.staff a where a.email = s.email and a.deactivated_at is null);
  else
    select u.id into who from public.staff a join auth.users u on lower(u.email) = a.email
      where a.id = m.coach_id and a.deactivated_at is null;   -- the coach whose thread it is in
  end if;
  if who is null then return; end if;
  return query
    select p.endpoint, p.p256dh, p.auth_key,
      case when m.from_coach then coalesce(nullif(m.author_name, ''), 'Your coach') else s.name end,
      left(replace(m.body, '**', ''), 160),
      case when not m.from_coach then '#/messages/' || s.id when is_staff then '#/me/messages' else '#/messages' end
    from public.push_subscriptions p where p.user_id = who;
end;
$$;
revoke execute on function public.push_targets(uuid, uuid) from public, anon, authenticated;
grant execute on function public.push_targets(uuid, uuid) to service_role;

-- The Edge Function removes a device whose push address has stopped working.
grant select, delete on public.push_subscriptions to service_role;

-- 4. Sign-up gate ---------------------------------------------------------------
-- Only emails on the student list (or the active staff list, or another app's list: login_in_other_app) can
-- create an account. Anyone else gets an error, so an open sign-up can't be abused.

create function public.gate_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.students where email = lower(new.email))
     and not exists (select 1 from public.staff where email = lower(new.email) and deactivated_at is null)
     and not public.login_in_other_app(new.email) then
    raise exception 'This email has not been invited.';
  end if;
  return new;
end;
$$;

create trigger gate_signup before insert on auth.users
  for each row execute function public.gate_signup();

-- 5. Admins ------------------------------------------------------------------------

-- There must always be an admin, so nobody can lock everyone out of the Users page.
create function public.keep_an_admin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.staff where 'admin' = any (roles) and deactivated_at is null) then
    raise exception 'There must always be at least one admin.';
  end if;
  return null;
end;
$$;
create trigger keep_an_admin after update or delete on public.staff
  for each statement execute function public.keep_an_admin();

-- The owner (step 8): other admins can't change their roles or email, or remove them.
-- The owner keeps the Admin role and can still change their own Coach role and name.
-- Only the SQL Editor can make someone the owner (or undo it).
create function public.protect_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- The SQL Editor (no signed-in user) can do anything.
  if auth.jwt() ->> 'email' is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'INSERT' then
    if new.owner then raise exception 'Only the SQL Editor can make someone the owner.'; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.owner then raise exception 'The owner can''t be removed.'; end if;
    return old;
  end if;
  if new.owner is distinct from old.owner then
    raise exception 'Only the SQL Editor can change who the owner is.';
  end if;
  if old.owner then
    if new.email <> old.email then raise exception 'The owner''s email can''t be changed here.'; end if;
    if not ('admin' = any (new.roles)) then raise exception 'The owner always keeps the Admin role.'; end if;
    if new.deactivated_at is not null then raise exception 'The owner can''t be deactivated.'; end if;
    if new.roles is distinct from old.roles and old.email <> lower(auth.jwt() ->> 'email') then
      raise exception 'Only the owner can change their own roles.';
    end if;
  end if;
  return new;
end;
$$;
create trigger protect_owner before insert or update or delete on public.staff
  for each row execute function public.protect_owner();

-- Staff who leave are deactivated (deactivated_at), not deleted, so they can come back with their history.
-- Deactivating someone (not yourself) leaves their students with no coach and ends any sign-in they have open (unless
-- their login is also a student's). Their password still works, so only someone who knows it learns the account is
-- deactivated: the page signs them straight back out and shows "Account Deactivated". They get no roles or data meanwhile.
-- Reactivating doesn't give their students back.
create function public.staff_deactivated() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deactivated_at is null or old.deactivated_at is not null then return null; end if;
  if new.email = lower(auth.jwt() ->> 'email') then raise exception 'You can''t deactivate yourself.'; end if;
  update public.students set coach_id = null where coach_id = new.id;
  delete from auth.sessions s using auth.users u
  where s.user_id = u.id and lower(u.email) = new.email
    and not exists (select 1 from public.students st where st.user_id = u.id or st.email = new.email)
    and not public.login_in_other_app(new.email);
  return null;
end;
$$;
create trigger staff_deactivated after update of deactivated_at on public.staff
  for each row execute function public.staff_deactivated();

-- Everyone, staff and students, for admins only (others get no rows).
-- last_sign_in_at comes from their login, so the page can tell who is active.
create function public.list_users()
returns table (kind text, id uuid, first_name text, last_name text, name text, pronouns text, email text,
               roles text[], invited_at timestamptz, last_sign_in_at timestamptz, owner boolean, deactivated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select 'staff'::text, s.id, s.first_name, s.last_name, s.name, s.pronouns, s.email, s.roles, s.invited_at, u.last_sign_in_at, s.owner,
         s.deactivated_at
  from public.staff s left join auth.users u on lower(u.email) = s.email
  where public.is_admin()
  union all
  select 'student'::text, st.id, st.first_name, st.last_name, st.name, st.pronouns, st.email, '{student}'::text[], st.invited_at,
         u.last_sign_in_at, false, null::timestamptz
  from public.students st left join auth.users u on u.id = st.user_id
  where public.is_admin();
$$;

-- Removes a staff member and their login (kept if they are also a student). Only once they're deactivated.
-- Their students are left with no coach, and their time as coach ends now.
create function public.delete_staff(p_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  s public.staff;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can delete staff.';
  end if;
  if exists (select 1 from public.staff where id = p_id and deactivated_at is null) then
    raise exception 'Deactivate them before deleting them.';
  end if;
  update public.student_coaches set ended_at = now() where staff_id = p_id and ended_at is null;
  delete from public.staff where id = p_id returning * into s;
  if s.id is null then return; end if;
  delete from auth.users u
  where lower(u.email) = s.email
    and not exists (select 1 from public.students st where st.user_id = u.id or st.email = s.email)
    and not public.login_in_other_app(s.email);
end;
$$;

-- Admins can change a signed-in student's email. Their login's email changes with it, so they sign in with the new one.
-- (Before they sign in, the invite form on their page changes the email instead.)
create function public.change_student_email(p_id uuid, p_email text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  new_email text := lower(trim(coalesce(p_email, '')));
  uid uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change a student''s email.';
  end if;
  if new_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email.';
  end if;
  select user_id into uid from public.students where id = p_id;
  if not found then raise exception 'That student no longer exists.'; end if;
  if exists (select 1 from public.staff where email = new_email) then
    raise exception 'A staff member already has that email.';
  end if;
  if exists (select 1 from auth.users where lower(email) = new_email and id is distinct from uid) then
    raise exception 'Another login already uses that email.';
  end if;
  begin
    update public.students set email = new_email where id = p_id;
  exception when unique_violation then
    raise exception 'Another student already has that email.';
  end;
  if uid is not null then
    update auth.users set email = new_email, updated_at = now() where id = uid;
    update auth.identities set identity_data = identity_data || jsonb_build_object('email', new_email), updated_at = now()
    where user_id = uid and provider = 'email';
  end if;
end;
$$;

-- The OLD address gets a notice when an admin changes a signed-in student's email (the Magic Link email with
-- {{ if .Data.email_changed_to }} wording and no sign-in button). It has to go out before the change, while the old
-- address still has a login: this checks the new email like change_student_email() does, stamps sent_by and
-- email_changed_to on the student's login, and returns the old email. The page sends the notice, then changes the email.
create function public.prepare_email_change(p_id uuid, p_email text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  new_email text := lower(trim(coalesce(p_email, '')));
  sender text;
  uid uuid;
  old_email text;
begin
  select first_name into sender from public.staff where email = lower(auth.jwt() ->> 'email') and 'admin' = any (roles)
    and deactivated_at is null;
  if sender is null then raise exception 'Only an admin can change a student''s email.'; end if;
  if new_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email.'; end if;
  select user_id into uid from public.students where id = p_id;
  if not found then raise exception 'That student no longer exists.'; end if;
  select email into old_email from auth.users where id = uid;
  if old_email is null then raise exception 'This student hasn''t signed in yet. Change the email in the invite form.'; end if;
  if lower(old_email) = new_email then raise exception 'That''s already their email.'; end if;
  if exists (select 1 from public.staff where email = new_email) then
    raise exception 'A staff member already has that email.';
  end if;
  if exists (select 1 from public.students where email = new_email and id <> p_id) then
    raise exception 'Another student already has that email.';
  end if;
  if exists (select 1 from auth.users where lower(email) = new_email) then
    raise exception 'Another login already uses that email.';
  end if;
  update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
    || jsonb_build_object('sent_by', sender, 'email_changed_to', new_email)
  where id = uid;
  return old_email;
end;
$$;

-- A student can be invited once they have a saved plan (one with a title) and a goal.
-- Asked by the Users page; the student's coach and admins only.
create function public.student_ready(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (public.is_admin() or public.can_coach(p_id))
    and exists (select 1 from public.plans where student_id = p_id and title <> '')
    and exists (select 1 from public.goals where student_id = p_id);
$$;

-- 6. Coaches -------------------------------------------------------------------------

-- Every coach a student has had: one row per coach, so a coach who comes back
-- reuses their row (started_at resets, ended_at clears) and never shows twice.
-- coach_name is kept so a past coach's name survives their staff row being removed.
-- No policies: everyone reads it through coaches_of(), and only the triggers write it.
create table public.student_coaches (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  staff_id uuid references public.staff (id) on delete set null,
  coach_name text not null default '',
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  unique (student_id, staff_id)
);
alter table public.student_coaches enable row level security;

-- A new student gets the coach who added them (unless it's themselves). After that only an admin can
-- change the coach (the SQL Editor, with no signed-in user, can too). Ending coaching leaves them with
-- no coach and no current plan; only an admin resumes it (a coach no longer sees an inactive student), which gives
-- them back the coach they had then, if that coach is still an active coach. Nobody can be their own coach.
create function public.check_student_coach() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  back uuid;
begin
  if tg_op = 'INSERT' and new.coach_id is null and public.is_coach()
     and new.email is distinct from lower(auth.jwt() ->> 'email') then
    new.coach_id := public.my_staff_id();
  end if;
  if tg_op = 'UPDATE' and new.training_ended_at is distinct from old.training_ended_at then
    if new.training_ended_at is not null then
      new.training_ended_at := now();
      new.coach_id := null;
      update public.plans set active = false where student_id = new.id and active;
      return new;
    end if;
    if auth.uid() is not null and not public.is_admin() then
      raise exception 'Only an admin can resume coaching.';
    end if;
    if new.coach_id is null and old.coach_id is null then
      select c.staff_id into back from public.student_coaches c
        join public.staff s on s.id = c.staff_id and 'coach' = any (s.roles) and s.deactivated_at is null
        where c.student_id = new.id and s.email is distinct from new.email
          and c.ended_at between old.training_ended_at - interval '5 minutes' and old.training_ended_at + interval '5 minutes'
        order by c.ended_at desc limit 1;
      new.coach_id := back;
      return new;
    end if;
  end if;
  if new.coach_id is not distinct from (case when tg_op = 'UPDATE' then old.coach_id end) then
    return new;
  end if;
  if auth.uid() is not null and not public.is_admin()
     and not (tg_op = 'INSERT' and new.coach_id = public.my_staff_id()) then
    raise exception 'Only an admin can change a student''s coach.';
  end if;
  if new.coach_id is not null and not exists (
    select 1 from public.staff where id = new.coach_id and 'coach' = any (roles) and deactivated_at is null
  ) then
    raise exception 'Pick an active staff member with the Coach role.';
  end if;
  if new.coach_id is not null and exists (select 1 from public.staff where id = new.coach_id and email = new.email) then
    raise exception 'Nobody can be their own coach.';
  end if;
  return new;
end;
$$;
create trigger check_student_coach before insert or update of coach_id, training_ended_at on public.students
  for each row execute function public.check_student_coach();

-- Keeps student_coaches in step: the old coach's row gets an end date, the new
-- coach gets a row (or their old one back).
create function public.log_student_coach() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.coach_id is not distinct from old.coach_id then return null; end if;
    update public.student_coaches set ended_at = now()
    where student_id = new.id and staff_id = old.coach_id and ended_at is null;
  end if;
  if new.coach_id is not null then
    insert into public.student_coaches (student_id, staff_id, coach_name)
    select new.id, s.id, coalesce(nullif(s.name, ''), s.email) from public.staff s where s.id = new.coach_id
    on conflict (student_id, staff_id) do update
      set coach_name = excluded.coach_name, started_at = now(), ended_at = null;
  end if;
  return null;
end;
$$;
create trigger log_student_coach after insert or update of coach_id, training_ended_at on public.students
  for each row execute function public.log_student_coach();

-- Active coaches' names, for staff (coaches can't read other staff rows).
create function public.coach_list() returns table (id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select s.id, coalesce(nullif(s.name, ''), s.email) from public.staff s
  where 'coach' = any (s.roles) and s.deactivated_at is null and (public.is_coach() or public.is_admin());
$$;

-- A student's current coach and past coaches, newest first. For admins, the student's coach, or the
-- student themselves (students can't read the staff table).
create function public.coaches_of(p_id uuid)
returns table (staff_id uuid, name text, is_current boolean, started_at timestamptz, ended_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.staff_id, coalesce(nullif(s.name, ''), nullif(c.coach_name, ''), s.email),
         c.staff_id is not null and c.staff_id = st.coach_id, c.started_at, c.ended_at
  from public.student_coaches c
  join public.students st on st.id = c.student_id
  left join public.staff s on s.id = c.staff_id
  where c.student_id = p_id
    and (public.is_admin() or public.can_coach(p_id) or p_id = public.my_student_id())
  order by 3 desc, coalesce(c.ended_at, c.started_at) desc;
$$;

-- End Coaching. A function because the coach can't read the student once their coach is cleared, and Postgres checks
-- an updated row against the read rules. Clears the next session too (the page logs it first if it has ended).
create function public.end_coaching(p_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not (public.is_admin() or public.can_coach(p_id)) then
    raise exception 'Only their coach or an admin can end coaching.';
  end if;
  update public.students
    set training_ended_at = now(), next_date = null, next_start = null, next_end = null, next_location = null
    where id = p_id and training_ended_at is null;
end;
$$;
revoke execute on function public.end_coaching(uuid) from public, anon;
grant execute on function public.end_coaching(uuid) to authenticated;

-- The students a coach has message threads with, plus the ones they coach now: just what the inbox and a thread
-- need (name, pronouns, coach), so an earlier coach still sees who an old conversation was with.
create function public.my_thread_students()
returns table (id uuid, first_name text, name text, pronouns text, email text, coach_id uuid, training_ended_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.first_name, s.name, s.pronouns, s.email, s.coach_id, s.training_ended_at
  from public.students s
  where public.is_coach() and (s.coach_id = public.my_staff_id()
    or exists (select 1 from public.messages m where m.student_id = s.id and m.coach_id = public.my_staff_id()))
  order by s.name;
$$;
revoke execute on function public.my_thread_students() from public, anon;
grant execute on function public.my_thread_students() to authenticated;


-- Submit a coaching session: the Coach Note (p_note, written by the page), the Session History row and submitted_at,
-- all or nothing. Runs as the caller, so the access rules still decide. The page only offers it once the session has
-- ended (local time).
create function public.submit_coaching_session(p_id uuid, p_note text) returns void
language plpgsql set search_path = '' as $$
declare
  c public.coaching_sessions;
begin
  select * into c from public.coaching_sessions where id = p_id and submitted_at is null for update;
  if not found then raise exception 'This coaching session was already submitted or deleted.'; end if;
  if c.session_date is null then raise exception 'This coaching session has no date. Set the next session first.'; end if;
  insert into public.coach_notes (student_id, session_date, body) values (c.student_id, c.session_date, p_note);
  insert into public.session_history (student_id, session_date, start_time, end_time, location)
    values (c.student_id, c.session_date, c.start_time, c.end_time, c.location)
    on conflict (student_id, session_date, start_time) do nothing;
  update public.coaching_sessions set submitted_at = now() where id = p_id;
end;
$$;


-- Puts a student's scheduled sessions in order. The Next Session becomes the earliest one that hasn't ended (or, when
-- all have ended, the last one, which stays as the ended Next Session until the coach sets a new one, as before);
-- every other ended one goes to Session History; the rest stay in upcoming_sessions. p_now is the caller's local
-- time, since "ended" depends on it (the page works this out the same way, applySchedule). The page calls it when
-- it loads a student whose sessions are out of step and after every change to them.
create function public.settle_sessions(p_student uuid, p_now timestamp) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.students;
  n public.upcoming_sessions;
begin
  if not (public.is_admin() or public.can_coach(p_student)) then
    raise exception 'Only their coach or an admin can change a student''s sessions.';
  end if;
  select * into s from public.students where id = p_student for update;
  if not found then return; end if;
  -- All of them in one place first. The Next Session wins over an upcoming one at the same time.
  if s.next_date is not null then
    insert into public.upcoming_sessions (student_id, session_date, start_time, end_time, location)
      values (s.id, s.next_date, s.next_start, s.next_end, s.next_location)
      on conflict (student_id, session_date, start_time) do update set end_time = excluded.end_time, location = excluded.location;
  end if;
  select * into n from public.upcoming_sessions
    where student_id = p_student and session_date + end_time > p_now order by session_date, start_time limit 1;
  if not found then
    select * into n from public.upcoming_sessions
      where student_id = p_student order by session_date desc, start_time desc limit 1;
  end if;
  if not found then return; end if;   -- nothing scheduled
  insert into public.session_history (student_id, session_date, start_time, end_time, location)
    select student_id, session_date, start_time, end_time, location from public.upcoming_sessions
    where student_id = p_student and id <> n.id and session_date + end_time <= p_now
    on conflict (student_id, session_date, start_time) do nothing;
  delete from public.upcoming_sessions
    where student_id = p_student and (id = n.id or session_date + end_time <= p_now);
  update public.students
    set next_date = n.session_date, next_start = n.start_time, next_end = n.end_time, next_location = n.location
    where id = p_student;
end;
$$;
revoke execute on function public.settle_sessions(uuid, timestamp) from public, anon;
grant execute on function public.settle_sessions(uuid, timestamp) to authenticated;

-- End Coaching clears the next session (the page does) and everything scheduled after it.
create function public.clear_upcoming_sessions() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.upcoming_sessions where student_id = new.id;
  return null;
end;
$$;
create trigger clear_upcoming_sessions after update of training_ended_at on public.students
  for each row when (new.training_ended_at is not null and old.training_ended_at is null)
  execute function public.clear_upcoming_sessions();

-- 7. Nothing here needs the anonymous (signed-out) role.
revoke execute on function public.claim_student() from anon;
revoke execute on function public.update_my_pronouns(text) from public, anon;
revoke execute on function public.delete_student(uuid) from public, anon;
revoke execute on function public.list_users() from public, anon;
revoke execute on function public.delete_staff(uuid) from public, anon;
revoke execute on function public.student_ready(uuid) from public, anon;
revoke execute on function public.coaches_of(uuid), public.my_staff_id(), public.coach_list() from public, anon;
revoke execute on function public.is_self(uuid), public.can_coach(uuid), public.can_coach_plan(uuid),
  public.can_coach_session(uuid) from public, anon;
revoke execute on function public.stamp_sender(text) from public, anon;
revoke execute on function public.login_in_other_app(text) from public, anon, authenticated;
revoke execute on function public.person_in_other_app(text) from public, anon, authenticated;
revoke execute on function public.staff_lookup(text) from public, anon;
grant execute on function public.staff_lookup(text) to authenticated;
revoke execute on function public.login_has_password(text) from public, anon;
grant execute on function public.login_has_password(text) to authenticated;
revoke execute on function public.submit_coaching_session(uuid, text) from public, anon;
grant execute on function public.submit_coaching_session(uuid, text) to authenticated;
revoke execute on function public.change_student_email(uuid, text), public.prepare_email_change(uuid, text) from public, anon;
grant execute on function public.delete_student(uuid), public.list_users(), public.delete_staff(uuid), public.student_ready(uuid),
  public.coaches_of(uuid), public.my_staff_id(), public.coach_list(), public.update_my_pronouns(text), public.stamp_sender(text),
  public.change_student_email(uuid, text), public.prepare_email_change(uuid, text),
  public.is_self(uuid), public.can_coach(uuid), public.can_coach_plan(uuid), public.can_coach_session(uuid) to authenticated;

-- Saved Hang Timers: anyone signed in keeps their own. Up to 10 for coaches and admins, 5 for students.
create table public.saved_timers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 40),
  sets int not null check (sets between 1 and 99),
  reps int not null check (reps between 1 and 99),
  hang int not null check (hang between 1 and 3600),
  gap int check (gap between 1 and 3600),    -- the rest between a set's reps; empty at 1 rep a set
  rest int check (rest between 1 and 3600),  -- the rest between sets; empty at 1 set
  note text constraint saved_timers_note_check check (length(note) <= 200),  -- the setup: edge, grip, added weight
  position int not null default 0,           -- the order the person dragged them into; a new one goes last (the trigger)
  created_at timestamptz not null default now()
);
create unique index saved_timers_name on public.saved_timers (user_id, lower(trim(name)));
alter table public.saved_timers enable row level security;
grant select, insert, update, delete on public.saved_timers to authenticated;
create policy "own: read" on public.saved_timers for select to authenticated using (user_id = (select auth.uid()));
create policy "own: add" on public.saved_timers for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own: change" on public.saved_timers for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own: delete" on public.saved_timers for delete to authenticated using (user_id = (select auth.uid()));
-- The lock makes two saves at once wait for each other, so they can't both slip past the count.
create function public.saved_timers_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  most int := case when public.is_coach() or public.is_admin() then 10 else 5 end;
begin
  perform pg_advisory_xact_lock(hashtextextended('saved_timers' || new.user_id::text, 0));
  if (select count(*) from public.saved_timers where user_id = new.user_id) >= most then
    raise exception 'You can save up to % timers. Delete one to save another.', most;
  end if;
  new.position := coalesce((select max(position) from public.saved_timers where user_id = new.user_id), 0) + 1;
  return new;
end $$;
create trigger saved_timers_limit before insert on public.saved_timers
  for each row execute function public.saved_timers_limit();
-- Saves a new order in one call: ids in the order wanted. Runs as the caller, so RLS keeps it to their own timers.
create function public.reorder_saved_timers(ids uuid[]) returns void
language sql set search_path = '' as $$
  update public.saved_timers t set position = o.n
  from unnest(ids) with ordinality as o(id, n)
  where t.id = o.id;
$$;
revoke execute on function public.reorder_saved_timers(uuid[]) from public, anon;
grant execute on function public.reorder_saved_timers(uuid[]) to authenticated;

-- 8. Make yourself an admin, a coach and the owner. Change this to the email you'll sign in with.
insert into public.staff (email, roles, owner) values (lower('you@example.com'), '{admin,coach}', true);
