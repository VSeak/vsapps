-- Coaches see only their own students (the user asked): a coach reads and changes only the students they coach right
-- now. Other coaches' students, students with no coach and inactive students are for admins only. A coach loses a
-- student the moment coaching ends or the student gets a new coach (only admins resume or delete inactive students),
-- but keeps their own old message threads, read only, with the student's name (my_thread_students).
-- Admins read everything (plans, sessions, notes, goals, Coach Notes, coaching sessions, Training Logs) but change only
-- what they could before; message threads stay private to the student and the coach. This is also what View As needs.
-- Run once in Supabase: SQL Editor → New query → paste → Run.
-- (schema.sql already includes this for a fresh project.)

-- Only the student's current coach, never for themselves (a student with no coach is no longer anyone's).
create or replace function public.can_coach(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_coach() and exists (
    select 1 from public.students where id = p and coach_id = public.my_staff_id()
  ) and not public.is_self(p);
$$;

-- Students: a coach reads and changes only their own. Read on the row's own column, not can_coach(id): a just-added
-- student (insert … returning) isn't visible to a function yet. Nobody can be their own coach (check_student_coach).
drop policy if exists "coach: read" on public.students;
drop policy if exists "coach: change own" on public.students;
drop policy if exists "coach: read own" on public.students;
create policy "coach: read own" on public.students for select to authenticated
  using ((select public.is_coach()) and coach_id = (select public.my_staff_id()));
create policy "coach: change own" on public.students for update to authenticated
  using (public.can_coach(id))
  with check ((select public.is_coach()) and coach_id = (select public.my_staff_id()));

drop policy if exists "coach: read" on public.plans;
create policy "coach: read" on public.plans for select to authenticated using (public.can_coach(student_id));
drop policy if exists "admin: read" on public.plans;
create policy "admin: read" on public.plans for select to authenticated using ((select public.is_admin()));

drop policy if exists "coach: read" on public.sessions;
create policy "coach: read" on public.sessions for select to authenticated using (public.can_coach_plan(plan_id));
drop policy if exists "admin: read" on public.sessions;
create policy "admin: read" on public.sessions for select to authenticated using ((select public.is_admin()));

drop policy if exists "coach: read" on public.notes;
create policy "coach: read" on public.notes for select to authenticated using (public.can_coach_session(session_id));
drop policy if exists "admin: read" on public.notes;
create policy "admin: read" on public.notes for select to authenticated using ((select public.is_admin()));

drop policy if exists "coach: read" on public.goals;
create policy "coach: read" on public.goals for select to authenticated using (public.can_coach(student_id));
drop policy if exists "admin: read" on public.goals;
create policy "admin: read" on public.goals for select to authenticated using ((select public.is_admin()));

-- Coach Notes: the student's coach reads, adds, edits and deletes them (an earlier coach's too); admins read them.
-- Never about yourself (can_coach and the admin rule both check).
drop policy if exists "coach: read" on public.coach_notes;
drop policy if exists "coach: add" on public.coach_notes;
drop policy if exists "coach: change" on public.coach_notes;
drop policy if exists "coach: delete" on public.coach_notes;
create policy "coach: read" on public.coach_notes for select to authenticated using (public.can_coach(student_id));
create policy "coach: add" on public.coach_notes for insert to authenticated with check (public.can_coach(student_id));
create policy "coach: change" on public.coach_notes for update to authenticated
  using (public.can_coach(student_id)) with check (public.can_coach(student_id));
create policy "coach: delete" on public.coach_notes for delete to authenticated using (public.can_coach(student_id));
drop policy if exists "admin: read" on public.coach_notes;
create policy "admin: read" on public.coach_notes for select to authenticated
  using ((select public.is_admin()) and not public.is_self(student_id));

drop policy if exists "staff: read" on public.session_history;
drop policy if exists "staff: add" on public.session_history;
create policy "staff: read" on public.session_history for select to authenticated
  using ((select public.is_admin()) or public.can_coach(student_id));
create policy "staff: add" on public.session_history for insert to authenticated
  with check ((select public.is_admin()) or public.can_coach(student_id));

drop policy if exists "staff: read" on public.upcoming_sessions;
create policy "staff: read" on public.upcoming_sessions for select to authenticated
  using ((select public.is_admin()) or public.can_coach(student_id));

drop policy if exists "coach: read" on public.exercise_logs;
create policy "coach: read" on public.exercise_logs for select to authenticated using (public.can_coach(student_id));
drop policy if exists "admin: read" on public.exercise_logs;
create policy "admin: read" on public.exercise_logs for select to authenticated using ((select public.is_admin()));

drop policy if exists "coach: read" on public.coaching_sessions;
create policy "coach: read" on public.coaching_sessions for select to authenticated using (public.can_coach(student_id));
drop policy if exists "admin: read" on public.coaching_sessions;
create policy "admin: read" on public.coaching_sessions for select to authenticated
  using ((select public.is_admin()) and not public.is_self(student_id));

-- Past and current coaches: admins, the student's coach, or the student themselves.
create or replace function public.coaches_of(p_id uuid)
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

create or replace function public.student_ready(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (public.is_admin() or public.can_coach(p_id))
    and exists (select 1 from public.plans where student_id = p_id and title <> '')
    and exists (select 1 from public.goals where student_id = p_id);
$$;

-- End Coaching. A function because the coach can't read the student once their coach is cleared, and Postgres checks
-- an updated row against the read rules. Clears the next session too (the page logs it first if it has ended).
create or replace function public.end_coaching(p_id uuid) returns void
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
create or replace function public.my_thread_students()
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

-- Resuming coaching is for admins now (a coach no longer sees an inactive student). It gives the student back to the
-- coach they had when coaching ended, if that coach is still an active coach; otherwise the admin picks one.
create or replace function public.check_student_coach() returns trigger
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
