// ---------- Coaches (students.coach_id, history from coaches_of()) ----------

// A coach who comes back has one row in coaches_of(), so they're never both current and past.
const fmtMonth = t => new Date(t).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
const coachSpan = c => c.is_current ? 'Since ' + fmtMonth(c.started_at)
  : c.ended_at ? `${fmtMonth(c.started_at)} – ${fmtMonth(c.ended_at)}` : 'From ' + fmtMonth(c.started_at);
const coachRow = c => `<li class="coach"><span>${esc(c.name)}</span><span class="muted">${coachSpan(c)}</span></li>`;
function coachesHTML(coaches, none) {
  const cur = coaches.find(c => c.is_current), past = coaches.filter(c => !c.is_current);
  return (cur ? `<ul class="list">${coachRow(cur)}</ul>` : none ? `<p class="muted">${none}</p>` : '')
    + (past.length ? `<h3 class="goal-group">Past Coaches</h3><ul class="list">${past.map(coachRow).join('')}</ul>` : '');
}

// ---------- Pages: a long list shows a few items at a time, with Newer and Older buttons ----------

const pageCount = (n, size) => Math.max(1, Math.ceil(n / size));
// The page's items, and the page (1 on up) kept in range, e.g. after a delete empties the last page.
function pageOf(list, page, size) {
  const p = Math.min(Math.max(1, page), pageCount(list.length, size));
  return [list.slice((p - 1) * size, p * size), p];
}
// names: the buttons, for a list that isn't newest first.
const pagerHTML = (page, n, size, names = ['Newer', 'Older']) => n > size ? `<nav class="pager" aria-label="Pages">
  <button type="button" class="small ghost" data-page="${page - 1}"${page > 1 ? '' : ' disabled'}>‹ ${names[0]}</button>
  <span class="muted">Page ${page} of ${pageCount(n, size)}</span>
  <button type="button" class="small ghost" data-page="${page + 1}"${page < pageCount(n, size) ? '' : ' disabled'}>${names[1]} ›</button></nav>` : '';
// go(page) redraws box. The pager stays where it was on screen (under a thumb on a phone) and keeps the focus.
function bindPager(box, go) {
  box.querySelector('.pager')?.addEventListener('click', e => {
    const b = e.target.closest('[data-page]');
    if (!b) return;
    const i = [...b.parentElement.children].indexOf(b), top = b.getBoundingClientRect().top;
    go(+b.dataset.page);
    const pager = box.querySelector('.pager');
    if (!pager) return;
    const nb = pager.children[i];
    window.scrollBy(0, nb.getBoundingClientRect().top - top);
    (nb.disabled ? pager.querySelector('button:not(:disabled)') : nb)?.focus({ preventScroll: true });
  });
}
// A box that shows draw(page) and pages by itself. at: { page }, kept across redraws of the card around it.
function pagedBox(box, at, draw) {
  const go = n => { at.page = n; box.innerHTML = draw(at.page); bindPager(box, go); };
  bindPager(box, go);
}

// ---------- Sessions card: Next Session (students.next_*) and Session History (session_history) ----------
// Coaches and admins set the next session; the student sees it at the top of their page until it ends.
// An ended next session shows as the newest past session straight away (historyOf), and is logged in
// session_history when someone updates or clears it (logEnded). Coaches and admins can add or delete past sessions.

const NEXT_COLS = 'next_date,next_start,next_end,next_location';
const fmtTime = t => new Date('1970-01-01T' + t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const localToday = () => new Date().toLocaleDateString('en-CA');   // YYYY-MM-DD in local time
// Once it has ended it isn't "next" any more: the student stops seeing it and the coach is asked to set a new one.
const nextPassed = s => !s.next_date || new Date(`${s.next_date}T${s.next_end}`) <= new Date();
const nextOverdue = s => !!s.next_date && nextPassed(s);
const hm = t => t ? t.slice(0, 5) : '';
const HISTORY_PAGE = 3;   // past sessions per page

// ---------- Several sessions ahead (upcoming_sessions: the ones after the Next Session) ----------
// A coach can schedule more than one. The Next Session is the earliest that hasn't ended; when it ends it goes to
// Session History and the one after it takes its place (settle_sessions() in schema.sql, which works it out the same
// way as applySchedule here).

const LATER_SHOWN = 3;    // sessions after the next one listed before Show All
const REPEAT_MAX = 12;    // weeks one Add can repeat for
const sessEnded = h => new Date(`${h.session_date}T${h.end_time}`) <= new Date();
const bySession = (a, b) => a.session_date.localeCompare(b.session_date) || a.start_time.localeCompare(b.start_time);
const sameSession = (a, b) => a.session_date === b.session_date && hm(a.start_time) === hm(b.start_time);
const localNow = () => `${localToday()}T${new Date().toTimeString().slice(0, 8)}`;
const nextOf = s => ({ session_date: s.next_date, start_time: s.next_start, end_time: s.next_end, location: s.next_location });
const addDays = (d, n) => { const x = day(d); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA'); };

// Puts a student's sessions in order as of now, on the row itself, so every page shows the same thing whether or not
// the database has caught up: next_* becomes the earliest session that hasn't ended (or, when all have, the last
// one, which shows as ended until the coach sets a new one), s.later the ones after it, and s.ended the other ended
// ones, which count as past sessions (historyOf). ups: their upcoming_sessions rows. True when the database is behind.
function applySchedule(s, ups = []) {
  const all = ups.filter(u => !s.next_date || !sameSession(u, nextOf(s))).map(u => ({ ...u }));
  if (s.next_date) all.push({ ...nextOf(s), isNext: true });
  all.sort(bySession);
  const coming = all.filter(h => !sessEnded(h)), past = all.filter(sessEnded), next = coming[0] ?? past.at(-1) ?? null;
  s.later = coming.slice(1);
  s.ended = past.filter(h => h !== next);
  Object.assign(s, { next_date: next?.session_date ?? null, next_start: next?.start_time ?? null, next_end: next?.end_time ?? null,
    next_location: next?.location ?? null });
  return s.ended.length > 0 || s.later.some(h => h.isNext) || (!!next && !next.isNext);
}
// Has the database put them in order (only their coach or an admin can), then reads them again. log: the student's
// session_history rows, refilled in place.
async function settleSessions(id, s, log) {
  must(await sb.rpc('settle_sessions', { p_student: id, p_now: localNow() }));
  const [row, ups, hist] = await Promise.all([
    sb.from('students').select(NEXT_COLS).eq('id', id).single().then(must),
    sb.from('upcoming_sessions').select('*').eq('student_id', id).then(must),
    sb.from('session_history').select('*').eq('student_id', id).then(must),
  ]);
  Object.assign(s, row);
  applySchedule(s, ups);
  log?.splice(0, Infinity, ...hist);
}
// Each student's upcoming_sessions rows, for a list of students.
function applySchedules(students, ups) {
  for (const s of students) applySchedule(s, ups.filter(u => u.student_id === s.id));
}

// Past sessions newest first, with ended scheduled sessions that aren't logged yet (an ended next session, and any
// before it the database hasn't moved yet) on top.
function historyOf(log, s) {
  const list = [...log];
  for (const h of [...(s.ended ?? []), ...(nextOverdue(s) ? [nextOf(s)] : [])])
    if (!list.some(x => sameSession(x, h))) list.push({ session_date: h.session_date, start_time: h.start_time, end_time: h.end_time, location: h.location });
  return list.sort((a, b) => b.session_date.localeCompare(a.session_date) || b.start_time.localeCompare(a.start_time));
}
// Before the next session changes, keep it in the history if it has ended. Logging it twice does nothing.
async function logEnded(id, s, log) {
  if (!nextOverdue(s)) return;
  const rows = await sb.from('session_history').upsert({ student_id: id, session_date: s.next_date, start_time: s.next_start,
    end_time: s.next_end, location: s.next_location }, { onConflict: 'student_id,session_date,start_time', ignoreDuplicates: true })
    .select().then(must);
  log?.push(...rows);
}
const historyItem = (h, right = '') => `<li class="hist"><span><strong>${esc(fmtSessionDay(h.session_date))}</strong>
  <span class="item-sub">${fmtTime(h.start_time)} – ${fmtTime(h.end_time)} · ${esc(h.location)}</span></span>${right}</li>`;
// "12 sessions since Mar 2026".
const historyCount = list => list.length ? `<p class="muted hist-count">${list.length} ${list.length === 1 ? 'session' : 'sessions'} since
  ${day(list.at(-1).session_date).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</p>` : '';

// One page of past sessions. hist = { log, page, notes? }: notes(date) counts Coach Notes from that day,
// for a Notes button, or Add Notes when there are none (the student page only). Every row can be deleted: an ended next session that isn't
// logged yet (no id) is deleted by clearing the next session without logging it.
function historyHTML(s, hist) {
  const list = historyOf(hist.log, s), [shown, page] = pageOf(list, hist.page, HISTORY_PAGE);
  hist.page = page;
  const right = h => {
    const n = hist.notes?.(h.session_date) || 0;
    const btns = (!hist.notes ? '' : n ? `<button type="button" class="small ghost" data-hist-notes="${h.session_date}">Notes (${n})</button>`
      : hist.readOnly ? '' : `<button type="button" class="small ghost" data-hist-add-notes="${h.session_date}">Add Notes</button>`)
      + (hist.readOnly ? '' : `<button type="button" class="small ghost danger" data-hist-del="${h.id || 'next'}">Delete</button>`);
    return `<div class="row">${btns}</div>`;
  };
  return `${historyCount(list)}
    ${shown.length ? `<ul class="list">${shown.map(h => historyItem(h, right(h))).join('')}</ul>` : '<p class="muted">No past sessions yet.</p>'}
    ${pagerHTML(page, list.length, HISTORY_PAGE)}
    ${hist.readOnly ? '' : '<button type="button" class="small" data-hist-add style="margin-top:.6rem">+ Add Past Session</button>'}`;
}

// The Next Session card: dark, like the one the student sees. Coming up, it says how soon; ended, it's struck through
// with Set Next Session; not set, it says so. The date and time are set in a dialog (sessionFields).
// edit: false for a coach who isn't theirs: they see it, without buttons. Coaching ended: no card.
// Under it, the sessions after it (s.later), each with Change and Remove, and + Add Session. all: every one is listed.
// plans: every session also gets a Plan button for its coaching session (its coach's student page; coaching-session.js
// names it Plan or Planned, csMarkPlans, and handles the press).
function nextCardHTML(s, edit = true, all = false, plans = false) {
  const planBtn = (h, cls) => plans ? `<button type="button" class="${cls}" data-plan="${h.session_date}|${hm(h.start_time)}">Plan</button>` : '';
  if (s.training_ended_at) return '';
  const p = pro(s.pronouns), overdue = nextOverdue(s), set = !!s.next_date && !overdue, later = s.later ?? [];
  const shown = all ? later : later.slice(0, LATER_SHOWN);
  const laterHTML = !set ? '' : `<div class="next-later">${later.length ? `<span class="eyebrow">Upcoming Sessions · ${later.length}</span>
      <ul>${shown.map(h => `<li><span><b>${esc(shortSessionDay(h.session_date))}</b><small>${fmtTime(h.start_time)} – ${fmtTime(h.end_time)} · ${esc(h.location)}</small></span>
        ${edit && h.id ? `<span class="row"><button type="button" class="small ghost" data-later-edit="${h.id}">Change</button>
          <button type="button" class="small ghost" data-later-del="${h.id}">Remove</button>${planBtn(h, 'small ghost')}</span>` : ''}</li>`).join('')}</ul>
      ${later.length > LATER_SHOWN ? `<button type="button" class="small ghost" data-next="all" aria-expanded="${all}">${all ? 'Show Fewer' : `Show All ${later.length}`}</button>` : ''}` : ''}
    ${edit ? '<button type="button" class="ghost next-add" data-next="add">+ Add Session</button>' : ''}</div>`;
  const n = set && Math.round((day(s.next_date) - day(localToday())) / 864e5);
  const date = s.next_date && day(s.next_date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return `<section class="next-card" id="nextCard">
    <div class="row between"><span class="eyebrow">Next Session</span>${overdue ? '<span class="pill warn">Ended</span>'
      : set ? `<span class="pill">${n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`}</span>` : ''}</div>
    <p class="next-day${overdue ? ' gone' : set ? '' : ' unset'}">${s.next_date ? esc(date) : 'Not set'}</p>
    ${set ? `<div class="next-meta"><span>${ICON_CLOCK}${fmtTime(s.next_start)} – ${fmtTime(s.next_end)}</span><span>${ICON_PIN}${esc(s.next_location)}</span></div>`
      : `<p class="next-say">${!edit ? `Only ${p.their} coach sets the next session.` : overdue ? `It's in Session History now. Set the next one so ${esc(s.first_name)} knows when to come in.`
        : `Set one so ${esc(s.first_name)} knows when to come in.`}</p>`}
    ${!edit ? '' : set ? `<div class="row next-btns"><button type="button" class="ghost" data-next="set">Change</button>
      <button type="button" class="ghost" data-next="clear">${later.length ? 'Remove' : 'Clear'}</button>${planBtn(nextOf(s), 'ghost')}</div>`
      : '<button type="button" class="next-go" data-next="set">Set Next Session</button>'}
    ${laterHTML}
  </section>`;
}
// "Tue, Oct 13", with the year when it isn't this one.
const shortSessionDay = d => day(d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric',
  ...(day(d).getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
// A scheduled session's fields, for the dialog. h: what they start at ({ session_date, start_time, end_time, location }).
// End Time follows Start Time (pairTimes). repeat: also ask how many weeks to repeat it for.
const sessionFields = (h, repeat = false) => `<div class="stack">
  <label>Date<input type="date" name="next_date" value="${esc(h.session_date || '')}" min="${localToday()}"
    required data-need="Pick the day." data-low="Pick today or a later day."></label>
  <div class="row">
    <label class="grow" style="min-width:120px">Start Time<input type="time" name="start_time" value="${hm(h.start_time)}" required data-need="Pick a start time."></label>
    <label class="grow" style="min-width:120px">End Time<input type="time" name="end_time" value="${hm(h.end_time)}" required data-need="Pick an end time." data-low="End after the start time."></label>
  </div>
  <label>Location<input name="location" value="${esc(h.location || '')}" maxlength="200" required
    data-need="Say where it is." autocomplete="off" placeholder="e.g. Gym/Wall"></label>
  ${repeat ? `<label>Repeat Weekly<span class="hint field-hint">Adds a session at the same time each week, so you only enter it once.</span>
    <select name="repeat"><option value="1">Just This One</option>${Array.from({ length: REPEAT_MAX - 1 }, (_, i) =>
      `<option value="${i + 2}">For ${i + 2} Weeks</option>`).join('')}</select></label>` : ''}
  <div data-clash></div></div>`;

// ---------- Double booking: a warning in the dialog, never a block (two students can share a session) ----------
const CLASH_SHOWN = 3;    // clashing sessions listed before "and n more"
const overlaps = (a, b) => a.session_date === b.session_date && hm(a.start_time) < hm(b.end_time) && hm(b.start_time) < hm(a.end_time);
// The sessions still to come of the other students s's coach has, each with who (the student's name).
async function coachBooked(s) {
  if (!s.coach_id) return [];
  const [studs, ups] = await Promise.all([
    sb.from('students').select('id,name,next_date,next_start,next_end').eq('coach_id', s.coach_id).neq('id', s.id)
      .is('training_ended_at', null).not('next_date', 'is', null).then(must),
    sb.from('upcoming_sessions').select('student_id,session_date,start_time,end_time,student:students!inner(name,coach_id)')
      .eq('student.coach_id', s.coach_id).neq('student_id', s.id).then(must),
  ]);
  const list = ups.map(u => ({ ...u, who: u.student.name }));
  for (const x of studs) {
    const h = { ...nextOf(x), student_id: x.id, who: x.name };
    if (!list.some(u => u.student_id === x.id && sameSession(u, h))) list.push(h);
  }
  return list.filter(h => !sessEnded(h));
}
// Watches a session dialog (sessionFields) and says, as the day and times change, which sessions they overlap: the
// student's own, and their coach's other students'. skip: the session being changed.
function watchClash(dlg, s, skip = null) {
  const form = dlg.querySelector('form'), box = dlg.querySelector('[data-clash]');
  const own = [...(s.next_date && !nextPassed(s) ? [nextOf(s)] : []), ...(s.later ?? [])]
    .filter(h => !skip || !sameSession(h, skip)).map(h => ({ ...h, mine: true }));
  let others = [];
  const draw = () => {
    if (!box.isConnected) return;
    const f = new FormData(form);
    const hits = f.get('next_date') && f.get('start_time') && f.get('end_time')
      ? [...new Set(scheduleRows(s.id, f).flatMap(r => [...own, ...others].filter(h => overlaps(h, r))))].sort(bySession) : [];
    const line = h => `<li>${h.mine ? `${esc(s.first_name)} already has a session` : `${esc(h.who)} has a session`}
      ${esc(shortSessionDay(h.session_date))}, ${fmtTime(h.start_time)} – ${fmtTime(h.end_time)}</li>`;
    box.innerHTML = hits.length ? `<div class="warn-box clash" role="alert"><strong>There is already a session planned for that time.</strong>
      <ul>${hits.slice(0, CLASH_SHOWN).map(line).join('')}${hits.length > CLASH_SHOWN ? `<li>And ${hits.length - CLASH_SHOWN} more</li>` : ''}</ul>
      Saving books both.</div>` : '';
  };
  form.addEventListener('input', draw);
  form.addEventListener('change', draw);
  draw();
  coachBooked(s).then(list => { others = list; draw(); }).catch(() => {});
}
// What the dialog asked for, as rows: one session, or one a week for as many weeks as picked.
const scheduleRows = (id, f) => Array.from({ length: Math.min(REPEAT_MAX, Math.max(1, +f.get('repeat') || 1)) }, (_, k) => ({
  student_id: id, session_date: addDays(f.get('next_date'), 7 * k), start_time: f.get('start_time'), end_time: f.get('end_time'),
  location: f.get('location').trim() }));
// Session History: one of the cards you rarely open, folded to its heading and a count until you tap it.
function historyCardHTML(s) {
  return `<section class="card" id="histCard" data-fold="history" data-fold-start>
    <div class="row between"><h2>Session History</h2><span class="fold-sum" id="histSum"></span></div>
    <p class="hint">${pro(s.pronouns).They} ${pro(s.pronouns).v('see', 'sees')} these too. Add a past session you ran, or notes from one.</p>
    <div id="historyBox"></div>
  </section>`;
}

// The fields for a past session added by hand (in ask()). End Time follows Start Time (pairTimes).
const pastSessionFields = () => `<div class="stack">
  <label>Date<input type="date" name="session_date" max="${localToday()}" required data-need="Pick the day." data-high="Pick today or an earlier day."></label>
  <div class="row">
    <label class="grow" style="min-width:120px">Start Time<input type="time" name="start_time" required data-need="Pick a start time."></label>
    <label class="grow" style="min-width:120px">End Time<input type="time" name="end_time" required data-need="Pick an end time." data-low="End after the start time."></label>
  </div>
  <label>Location<input name="location" maxlength="200" required data-need="Say where it was." autocomplete="off" placeholder="e.g. Gym/Wall"></label></div>`;
// "HH:MM" plus n minutes, kept within the day.
const addMins = (t, n) => {
  const [h, m] = t.split(':').map(Number), x = Math.max(0, Math.min(h * 60 + m + n, 1439));
  return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
};
const mins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
// A dialog's Start Time and End Time: End Time's min is a minute after the start, and picking a start
// fills the end in an hour later (or, when both were set, moves the end with it so the length stays).
function pairTimes(dlg) {
  const start = dlg.querySelector('[name="start_time"]'), end = dlg.querySelector('[name="end_time"]');
  let was = start.value;
  const follow = () => { end.min = start.value ? addMins(start.value, 1) : ''; };
  start.addEventListener('input', () => {
    if (start.value) end.value = addMins(start.value, was && end.value ? mins(end.value) - mins(was) : 60);
    was = start.value;
    follow();
  });
  follow();
}

// Saves or clears the next session (redrawing the card), and runs Session History in place.
// hist = { log, page, readOnly?, notes?, showNotes?, addNotes?, changed? }: readOnly (another coach's student) has no
// Delete buttons and no next session form; showNotes(date) opens Coach Notes from that day;
// addNotes(date) starts a Coach Note for that day;
// changed() runs after the next session or the history changes.
function bindSessions(id, s, hist) {
  const box = $('#historyBox');
  const drawHistory = () => {
    box.innerHTML = historyHTML(s, hist);
    bindPager(box, page => { hist.page = page; drawHistory(); });
    const n = historyOf(hist.log, s).length, sum = $('#histSum');
    if (sum) sum.textContent = n ? `${n} since ${day(historyOf(hist.log, s).at(-1).session_date).toLocaleDateString(undefined, { month: 'short' })}` : 'None yet';
  };
  hist.redraw = drawHistory;   // e.g. after a Coach Note changes its Notes count
  drawHistory();
  const redrawNext = () => { $('#nextCard').outerHTML = nextCardHTML(s, !hist.readOnly, hist.allLater, hist.plans); bindSessions(id, s, hist); };
  // A session's open coaching session goes where the session goes (the student page: hist.plans). A change that
  // doesn't land (two at one time) is left for the Coaching Session card to sort out (csSync).
  const movePlan = async (old, to) => {
    if (hist.plans) await sb.from('coaching_sessions').update({ session_date: to.session_date, start_time: to.start_time, end_time: to.end_time,
      location: to.location }).eq('student_id', id).is('submitted_at', null).eq('session_date', old.session_date).eq('start_time', old.start_time);
  };
  // Removing a session that has a coaching session: a box to delete that too. Left unticked, it moves to the next
  // session that has none (csSync).
  const planAsk = c => c ? `<label class="check"><input type="checkbox" name="drop_plan">Also delete its coaching session</label>
    <p class="hint">Left unticked, its coaching session moves to the next session that doesn't have one.</p>` : '';
  const dropPlan = async (c, f) => { if (c && f.get('drop_plan')) await hist.dropPlan(c); };
  // Runs change() (a change to the next session or the ones after it), has the database put them back in order,
  // then redraws the card and the history.
  const change = (btn, fn, msg) => busy(btn, async () => {
    await fn();
    await settleSessions(id, s, hist.log);
    hist.page = 1;
    redrawNext();
    hist.changed?.();
    flash(msg);
  });
  // Changes the next session itself. keep: log an ended one in the history first.
  const save = (btn, patch, msg, keep = true) => change(btn, async () => {
    if (keep) await logEnded(id, s, hist.log);
    must(await sb.from('students').update(patch).eq('id', id));
  }, msg);
  // Adds sessions (one, or one a week): each lands in order, the earliest as the Next Session. One already there stays.
  const addSessions = (btn, rows, msg) => change(btn, async () => {
    must(await sb.from('upcoming_sessions').upsert(rows, { onConflict: 'student_id,session_date,start_time', ignoreDuplicates: true }));
  }, msg);
  const taken = e => e.code === '23505' ? new Error('There is already a session at that time.') : e;
  const noNext = { next_date: null, next_start: null, next_end: null, next_location: null };
  box.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.histNotes) hist.showNotes?.(b.dataset.histNotes);
    else if (b.dataset.histAddNotes) hist.addNotes?.(b.dataset.histAddNotes);
    else if (b.dataset.histDel === 'next') {
      if (await ask({ title: 'Delete This Session?', ok: 'Delete', warn: true,
        body: `<p>${esc(fmtSessionDay(s.next_date))} comes off ${pro(s.pronouns).their} Session History, and the next session is cleared. This can't be undone.</p>` }))
        save(b, noNext, 'Session deleted.', false);
    } else if (b.dataset.histDel) {
      const h = hist.log.find(x => x.id === b.dataset.histDel);
      if (h && await ask({ title: 'Delete This Session?', ok: 'Delete', warn: true,
        body: `<p>${esc(fmtSessionDay(h.session_date))} comes off ${pro(s.pronouns).their} Session History. This can't be undone.</p>` }))
        busy(b, async () => {
          must(await sb.from('session_history').delete().eq('id', h.id));
          hist.log.splice(hist.log.indexOf(h), 1);
          drawHistory();
          hist.changed?.();
          flash('Session deleted.');
        });
    } else if ('histAdd' in b.dataset) {
      const asked = ask({ title: 'Add a Past Session', ok: 'Add Session', body: pastSessionFields() });
      pairTimes($('#dlg'));
      const f = await asked;
      if (!f) return;
      busy(b, async () => {
        const { data, error } = await sb.from('session_history').insert({ student_id: id, session_date: f.get('session_date'),
          start_time: f.get('start_time'), end_time: f.get('end_time'), location: f.get('location').trim() }).select().single();
        if (error) throw error.code === '23505' ? new Error('That session is already in the history.') : error;
        hist.log.push(data);
        hist.page = Math.ceil((historyOf(hist.log, s).indexOf(data) + 1) / HISTORY_PAGE);   // the page it landed on
        drawHistory();
        hist.changed?.();
        flash('Session added.');
      });
    }
  };

  // Set Next Session / Change opens the dialog; Clear asks first.
  const card = $('#nextCard');
  if (card) card.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    const p = pro(s.pronouns), later = s.later ?? [], d = b.dataset;
    const added = n => n > 1 ? `${n} sessions added.` : 'Session added.';
    if (d.next === 'all') { hist.allLater = !hist.allLater; redrawNext(); $('#nextCard [data-next="all"]')?.focus(); return; }
    if (d.next === 'clear') {
      const c = hist.planFor?.(nextOf(s));
      const f = await ask(later.length ? { title: 'Remove This Session?', ok: 'Remove', warn: true,
          body: `<p>${esc(shortSessionDay(s.next_date))} is removed, and ${esc(shortSessionDay(later[0].session_date))} becomes ${p.their} next session.</p>${planAsk(c)}` }
        : { title: 'Clear the Next Session?', ok: 'Clear', warn: true, body: `<p>${p.They} won't see a next session until you set one.</p>${planAsk(c)}` });
      if (f) change(b, async () => {
        await logEnded(id, s, hist.log);
        must(await sb.from('students').update(noNext).eq('id', id));
        await dropPlan(c, f);
      }, later.length ? 'Session removed.' : 'Next session cleared.');
      return;
    }
    // A session after the next one: Change or Remove.
    const h = later.find(x => x.id && x.id === (d.laterEdit || d.laterDel));
    if (h && d.laterDel) {
      const c = hist.planFor?.(h);
      const f = await ask({ title: 'Remove This Session?', ok: 'Remove', warn: true,
        body: `<p>${esc(shortSessionDay(h.session_date))}, ${fmtTime(h.start_time)} – ${fmtTime(h.end_time)}, comes off ${p.their} upcoming sessions.</p>${planAsk(c)}` });
      if (f) change(b, async () => { must(await sb.from('upcoming_sessions').delete().eq('id', h.id)); await dropPlan(c, f); }, 'Session removed.');
      return;
    }
    if (h) {
      const asked = ask({ title: 'Change This Session', ok: 'Save Session', body: sessionFields(h) });
      pairTimes($('#dlg'));
      watchClash($('#dlg'), s, h);
      const f = await asked;
      if (f) change(b, async () => {
        const to ={ session_date: f.get('next_date'), start_time: f.get('start_time'), end_time: f.get('end_time'), location: f.get('location').trim() };
        const { error } = await sb.from('upcoming_sessions').update(to).eq('id', h.id);
        if (error) throw taken(error);
        await movePlan(h, to);
      }, 'Session saved.');
      return;
    }
    // + Add Session: starts a week after the last one scheduled, at the same time and place.
    if (d.next === 'add') {
      const last = later.at(-1) ?? nextOf(s);
      const asked = ask({ title: 'Add a Session', ok: 'Add Session', body: `<p class="hint">It goes in order with the others. When one ends, the one after it becomes the next session by itself.</p>
        ${sessionFields({ ...last, session_date: addDays(last.session_date, 7) }, true)}` });
      pairTimes($('#dlg'));
      watchClash($('#dlg'), s);
      const f = await asked;
      if (f) { const rows = scheduleRows(id, f); addSessions(b, rows, added(rows.length)); }
      return;
    }
    if (d.next !== 'set') return;
    // Set Next Session (none, or it has ended): one session, or one a week. Change: the next session itself.
    const fresh = nextOverdue(s) || !s.next_date;
    const asked = ask({ title: fresh ? 'Set the Next Session' : 'Change the Next Session', ok: 'Save Session',
      body: `<p class="hint">${p.They} ${p.v('see', 'sees')} it at the top of ${p.their} page until it ends. Then it moves to Session History.</p>
        ${sessionFields(fresh ? { start_time: s.next_start, end_time: s.next_end, location: s.next_location } : nextOf(s), fresh)}` });
    pairTimes($('#dlg'));
    watchClash($('#dlg'), s, fresh ? null : nextOf(s));
    const f = await asked;
    if (!f) return;
    const rows = scheduleRows(id, f);
    if (fresh) addSessions(b, rows, rows.length > 1 ? added(rows.length) : 'Next session saved.');
    else change(b, async () => {
      const old = nextOf(s), to = rows[0];
      must(await sb.from('students').update({ next_date: to.session_date, next_start: to.start_time, next_end: to.end_time,
        next_location: to.location }).eq('id', id));
      await movePlan(old, to);
    }, 'Next session saved.');
  };
  hist.drawn?.();
}

// The student's own past sessions, near the bottom of their page, a page at a time. Hidden until they have one.
function studentHistory(log, next) {
  const list = historyOf(log, next || {});
  let page = 1;
  const draw = () => {
    const [shown, p] = pageOf(list, page, HISTORY_PAGE);
    return `<ul class="list">${shown.map(h => historyItem(h)).join('')}</ul>${pagerHTML(p, list.length, HISTORY_PAGE)}`;
  };
  // Headed by the count, big, and when they started: "Your Sessions · Since Aug 2026 · 8". The list is newest first.
  const since = list.length && day(list.at(-1).session_date).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  return {
    html: list.length ? `<section class="card" id="historyCard"><div class="count-head">
      <div><h2>Your Sessions</h2><p class="muted">Since ${since}</p></div><span class="big-num">${list.length}</span></div>
      <div id="myHistory">${draw()}</div></section>` : '',
    bind() {
      const box = $('#myHistory');
      const go = n => { page = n; box.innerHTML = draw(); bindPager(box, go); };
      if (box) bindPager(box, go);
    },
  };
}

// ---------- Coaching Status card (students.training_ended_at: null while they are coached) ----------

// edit: false for a coach who isn't theirs (read only).
// The coach they had when coaching ended: the one whose time as coach ended then (older ends used the browser clock).
const endedCoach = (s, coaches) => s.training_ended_at && coaches.find(c => c.ended_at
  && Math.abs(new Date(c.ended_at) - new Date(s.training_ended_at)) < 5 * 60e3)?.staff_id;
// Only an admin resumes (a coach no longer sees an inactive student); it gives them back to that coach if they are
// still a coach (check_student_coach), otherwise the admin picks one.
function trainingCardHTML(s, coaches, edit = true) {
  const done = s.training_ended_at, p = pro(s.pronouns);
  // Never invited: nothing of theirs to archive, so they can be deleted while still active (delete_student() agrees).
  const fresh = !s.user_id && !s.invited_at;
  const was = done && coaches.find(c => c.staff_id && c.staff_id === endedCoach(s, coaches));
  return `<section class="card" id="trainingCard" data-fold-start>
    <div class="row between"><h2>Coaching Status</h2><span class="tag ${done ? 'danger' : 'ok'}">${done ? 'Inactive' : 'Active'}</span></div>
    ${!edit ? `<p class="hint">${done ? `Coaching ended ${fmtDay(done)}.` : 'Being coached.'} Only ${p.their} coach can change this.</p>`
    : `<p class="hint">${done ? `Coaching ended ${fmtDay(done)}. ${p.Their} plans, goals, and notes are kept, and ${p.they} can still sign in.
        ${was ? `Resuming makes ${esc(was.name)} ${p.their} coach again, if they still coach.` : `After resuming, pick ${p.their} coach.`}
        Delete ${p.them} only if ${p.they} ${p.v('were', 'was')} added by mistake.`
      : `When ${p.they} ${p.v('stop', 'stops')} being coached, end coaching here. ${p.They} ${p.v('move', 'moves')} to Inactive, ${p.their} current plan becomes a past plan, and ${p.they} ${p.v('have', 'has')} no coach.${me.isAdmin ? '' : ` Only admins see inactive students, so ${p.they}'ll leave your Students list.`}
        ${fresh ? `${p.They} ${p.v("haven't", "hasn't")} been invited yet, so you can also delete ${p.them} if ${p.they} ${p.v('were', 'was')} added by mistake.` : ''}`}</p>
    <div class="row"><button type="button" class="${done ? 'primary' : 'ghost'}" data-act="training">${done ? 'Resume Coaching' : 'End Coaching'}</button>
      ${done || fresh ? '<button type="button" class="ghost danger" data-act="del-student">Delete Student</button>' : ''}</div>`}
  </section>`;
}

// Ends their coaching (clearing the next session and their coach, after logging it if it has ended) or resumes it,
// then redraw() the page.
function bindTraining(id, s, redraw) {
  $('#trainingCard [data-act="training"]')?.addEventListener('click', async e => {
    e.stopPropagation();   // not the page's own data-act handler
    const done = !s.training_ended_at, btn = e.currentTarget, p = pro(s.pronouns);
    if (done && !await ask({ title: `End Coaching for ${s.first_name}?`, ok: 'End Coaching',
      body: `<p>${p.They} ${p.v('move', 'moves')} to Inactive, ${p.their} current plan becomes a past plan, ${p.their} next session is cleared, and ${p.they} no longer ${p.v('have', 'has')} a coach. Plans, goals, notes, and past sessions stay, and ${p.they} can still sign in.</p>
        ${me.isAdmin ? '' : `<p>Only admins see inactive students, so ${p.they}'ll leave your Students list. An admin can resume coaching.</p>`}` })) return;
    busy(btn, async () => {
      if (done) await logEnded(id, s);
      // Ending goes through end_coaching(): the coach can't read the student once their coach is cleared.
      if (done) must(await sb.rpc('end_coaching', { p_id: id }));
      else must(await sb.from('students').update({ training_ended_at: null }).eq('id', id));
      flash(done ? `Coaching ended for ${s.first_name}.` : `Coaching resumed for ${s.first_name}.`);
      if (done && !me.isAdmin) goTo('#/students'); else redraw();
    });
  });
}

// What the student sees: a dark card with how soon it is (Today, Tomorrow, In 3 days), gone once it has ended.
const ICON_CLOCK = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
  aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
const ICON_PIN = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
  stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>`;
function nextSessionAlert(s) {
  if (!s || nextPassed(s)) return '';
  const d = day(s.next_date), n = Math.round((d - day(localToday())) / 864e5);
  const date = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric',
    ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
  return `<section class="next-card">
    <div class="row between"><span class="eyebrow">Next Session</span><span class="pill">${n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`}</span></div>
    <p class="next-day">${esc(date)}</p>
    <div class="next-meta"><span>${ICON_CLOCK}${fmtTime(s.next_start)} – ${fmtTime(s.next_end)}</span><span>${ICON_PIN}${esc(s.next_location)}</span></div>
    ${s.later?.length ? `<div class="next-later"><span class="eyebrow">Upcoming Sessions</span>
      <ul>${s.later.map(h => `<li><span><b>${esc(shortSessionDay(h.session_date))}</b><small>${fmtTime(h.start_time)} – ${fmtTime(h.end_time)} · ${esc(h.location)}</small></span></li>`).join('')}</ul></div>` : ''}
  </section>`;
}

// ---------- Goals (current → achieved or archived) ----------

// A timestamp, or a plain date (YYYY-MM-DD, read as that local day).
const fmtDay = t => (t.length === 10 ? day(t) : new Date(t)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
// Current goals oldest first; achieved and archived newest first.
const sortGoals = goals => goals.sort((a, b) =>
  ((b.status === 'current') - (a.status === 'current')) ||
  (a.status === 'current' ? a.created_at.localeCompare(b.created_at) : (b.done_at || '').localeCompare(a.done_at || '')));
const goalItem = (g, sub, right) => `<li class="goal"><div class="goal-text"><p>${para(g.body)}</p>
  ${sub ? `<span class="item-sub">${sub}</span>` : ''}</div>${right}</li>`;

const GOALS_PAGE = 3;   // goals per page, in each group
const goalBtns = (g, ...list) => `<div class="row">${list.map(([act, label, cls]) =>
  `<button type="button" class="small ${cls || 'ghost'}" data-act="${act}" data-goal="${g.id}">${label}</button>`).join('')}</div>`;
// Each group pages by itself. Current goals are oldest first, so their buttons aren't Newer and Older.
// Each group: [the line under a goal, its buttons, pager names].
const GOAL_GROUPS = {
  current: [() => '', g => goalBtns(g, ['goal-achieved', 'Achieved', 'primary'], ['goal-edit', 'Edit'], ['goal-archive', 'Archive']),
    ['Previous', 'Next']],
  achieved: [g => 'Achieved ' + fmtDay(g.done_at), g => goalBtns(g, ['goal-current', 'Undo'], ['goal-date', 'Edit Date'], ['goal-archive', 'Archive'])],
  archived: [g => 'Archived ' + fmtDay(g.done_at), g => goalBtns(g, ['goal-current', 'Restore'], ['goal-delete', 'Delete', 'ghost danger'])],
};
// One group's page (at[st].page, kept in range here), with its pager. at.readOnly: no buttons (another coach's student).
function goalGroupHTML(goals, st, at) {
  const list = goals.filter(g => g.status === st), [sub, btns, names] = GOAL_GROUPS[st], [shown, page] = pageOf(list, at[st].page, GOALS_PAGE);
  at[st].page = page;
  return `<ul class="list">${shown.map(g => goalItem(g, sub(g), at.readOnly ? '' : btns(g))).join('')}</ul>${pagerHTML(page, list.length, GOALS_PAGE, names)}`;
}

function coachGoalsHTML(goals, p, at) {
  const n = st => goals.filter(g => g.status === st).length;
  const box = st => `<div data-goals="${st}">${goalGroupHTML(goals, st, at)}</div>`;
  return `<h2>Goals</h2>
    <p class="hint">${p.They} ${p.v('see', 'sees')} current and achieved goals on ${p.their} page. Archived goals are hidden from ${p.them}.</p>
    ${n('current') ? box('current') : '<p class="muted">No current goals.</p>'}
    ${at.readOnly ? '' : `<form id="goalForm" class="row" data-save style="margin-top:.6rem">
      <input name="body" class="grow" maxlength="500" required data-need="Write the goal first." autocomplete="off" placeholder="e.g. Send a V5 by spring">
      <button class="primary">+ Add Goal</button>
    </form>`}
    ${n('achieved') ? `<h3 class="goal-group">Achieved</h3>${box('achieved')}` : ''}
    ${n('archived') ? `<details class="goal-group"${at.archivedOpen ? ' open' : ''}><summary>Archived (${n('archived')})</summary>${box('archived')}</details>` : ''}`;
}

// ---------- Coach Notes (coach_notes: coaches only; a session_date makes it notes from that session) ----------

// Newest first, by the session's day (or the day a general note was written).
const cnoteDay = n => n.session_date || new Date(n.created_at).toLocaleDateString('en-CA');
const sortCoachNotes = list => list.sort((a, b) => cnoteDay(b).localeCompare(cnoteDay(a)) || b.created_at.localeCompare(a.created_at));
const fmtSessionDay = d => day(d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const CNOTE_FILTERS = [['all', 'All'], ['session', 'Sessions'], ['general', 'General']];
const CNOTES_PAGE = 3;   // notes per page
const PLANS_PAGE = 3, SNOTES_PAGE = 3;   // Training Plans and Student Notes per page, on a student's page
const cnoteIn = (n, filter) => filter === 'all' || (filter === 'session') === !!n.session_date;
const cnoteDateField = (value = '') => `<label>Session Date<span class="hint field-hint">Leave the date empty for a general note.</span>
    <input type="date" name="session_date" value="${esc(value)}" max="${localToday()}" data-high="Pick today or an earlier day."></label>`;

// edit: the student's coach, who can edit any note; other coaches edit only their own.
// Laid out like the Master Exercise List: the note on the left, its actions on the right, under a Notes / Actions head.
const coachNoteItem = (n, edit) => `<div class="note-wrap goal" id="cnote-${n.id}"><div class="goal-text">
    <strong>${n.session_date ? 'Session on ' + esc(fmtSessionDay(n.session_date)) : 'General Note'}</strong>
    <p>${para(n.body)}</p>
    <div class="note-meta">${esc(n.author_name || 'Coach')} · ${fmtWhen(n.created_at)}${n.edited_at ? ' · Edited ' + fmtWhen(n.edited_at) : ''}</div></div>
    ${edit ? `<div class="row ex-actions"><button type="button" class="small ghost" data-act="cnote-edit" data-cnote="${n.id}">Edit</button>
    <button type="button" class="small ghost danger" data-act="cnote-delete" data-cnote="${n.id}">Delete</button></div>` : ''}</div>`;

// Days of past sessions with no note, newest first: every one newer than the newest session that has a note
// (so older, backfilled sessions stop counting once a newer one is noted). Past sessions come from historyOf:
// Session History plus an ended next session. None once coaching ends, or for another coach's student. log: session_history rows.
function cnoteMissing(notes, s, log) {
  if (s.training_ended_at || !canCoach(s)) return [];
  const noted = new Set(notes.map(n => n.session_date)), days = [...new Set(historyOf(log, s).map(h => h.session_date))];
  const upTo = days.findIndex(d => noted.has(d));
  return upTo < 0 ? days : days.slice(0, upTo);
}

const CNOTE_MISSING_SHOWN = 3;   // missing sessions listed before "and n more"

// at = { filter, page, day?, allMissing? }: which notes show, which page of them (kept in range here), day, the
// missing session the coach picked to write up, and allMissing once they tapped "and n more".
function coachNotesHTML(notes, s, log, at) {
  const p = pro(s.pronouns), list = notes.filter(n => cnoteIn(n, at.filter)), [shown, page] = pageOf(list, at.page, CNOTES_PAGE);
  at.page = page;
  // Missing session notes: the card turns the warn color (renderCoachNotes) and the form starts with the picked
  // (or newest) one's date filled in. It's the field's starting value, so the card isn't marked unsaved until the
  // coach writes something.
  const missing = cnoteMissing(notes, s, log);
  const writeUp = historyOf(log, s).some(h => h.session_date === at.day) ? at.day : missing[0] || '';
  const more = at.allMissing ? 0 : Math.max(0, missing.length - CNOTE_MISSING_SHOWN);
  const pick = missing.length > 1 ? `<span class="row" style="margin-top:.5rem">${missing.slice(0, missing.length - more).map(d =>
    `<button type="button" class="small ghost" data-cnote-day="${d}">${esc(fmtSessionDay(d))}</button>`).join('')}
    ${more ? `<button type="button" class="small ghost" data-cnote-more aria-expanded="false">And ${more} More</button>`
      : at.allMissing && missing.length > CNOTE_MISSING_SHOWN ? '<button type="button" class="small ghost" data-cnote-more aria-expanded="true">Show Fewer</button>' : ''}</span>` : '';
  return `<div class="row between"><h2>Coach Notes</h2>${missing.length ? '<span class="tag warn">Needs Note</span>' : ''}</div>
    <p class="hint">Private to ${p.their} coach and admins: ${p.they} never ${p.v('see', 'sees')} these.${canCoach(s) ? ' Give a note a session date to keep what came up in that session.' : ''}</p>
    ${!canCoach(s) ? '' : missing.length === 1 ? `<p class="warn-box" role="status"><strong>The session on ${esc(fmtSessionDay(missing[0]))} is over.</strong>
      Note how it went while it's fresh.${writeUp === missing[0] ? ' Its date is filled in below.' : ''}</p>`
    : missing.length ? `<div class="warn-box" role="status"><strong>${missing.length} sessions have no notes yet.</strong>
      Pick one to fill in its date below, then add its note.${pick}</div>` : ''}
    ${canCoach(s) ? `<form id="cnoteForm" class="stack" data-save>
      <label>Notes${rich(`<textarea name="body" rows="3" maxlength="4000" data-grow required data-need="Write notes first."></textarea>`)}</label>
      ${cnoteDateField(writeUp)}
      <button class="primary">+ Add Notes</button>
    </form>` : ''}
    ${notes.length ? `<div class="seg" role="radiogroup" aria-label="Show" style="margin:1.1rem 0 .3rem">${CNOTE_FILTERS.map(([k, label]) =>
      `<label><input type="radio" name="cnote_filter" value="${k}"${k === at.filter ? ' checked' : ''}>${label} (${notes.filter(n => cnoteIn(n, k)).length})</label>`).join('')}</div>` : ''}
    ${shown.length ? '<div class="list-head"><span>Notes</span><span class="ex-actions">Actions</span></div>' : ''}
    ${shown.map(n => coachNoteItem(n, canCoach(s))).join('') ||`<p class="muted">${notes.length ? 'None here yet.' : 'No coach notes yet.'}</p>`}
    ${pagerHTML(page, list.length, CNOTES_PAGE)}`;
}
