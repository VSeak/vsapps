// ---------- View As (admins only, read only) ----------

// An admin sees the site as one student or one coach sees it (the user asked), from that person's #/user/<id>.
// It swaps `me` for theirs, so every page draws as it would for them. The database still answers as the admin
// (admins read everything), so the pages' own filters (coach_id = me.staffId, me.student.id) keep it to what that
// person sees. Nothing can be saved: while it is on, guardViewAs() refuses every write before it leaves the page.
// Messages are left out (the threads stay private to the student and coach) and so are the admin's own Hang Timers.
// A reload or Sign Out ends it.
let viewAs = null;   // { kind: 'student' | 'coach', name, back: the hash Exit returns to, real: the admin's own `me` }
const VIEW_RO = 'View As is read only, so nothing was saved.';
// Calls that only read, so View As lets them through. Every other rpc is refused while it is on.
const VIEW_READ_RPCS = ['coaches_of', 'coach_list', 'list_users', 'student_ready', 'my_roles'];

// Wraps the client once (boot): insert, update, upsert and delete, and any rpc not listed above, answer with an error
// while View As is on. The refusal is a stand-in query that takes any chained call (.eq, .select, .single) and
// rejects when awaited, so pages show it like any failed save.
function guardViewAs(client) {
  const from = client.from.bind(client), rpc = client.rpc.bind(client);
  const refuse = () => {
    const err = new Error(VIEW_RO);
    const ro = new Proxy(() => ro, { get: (_, k) => k === 'then' ? (ok, no) => Promise.reject(err).then(ok, no) : () => ro });
    return ro;
  };
  client.from = table => {
    const q = from(table);
    if (viewAs) for (const m of ['insert', 'update', 'upsert', 'delete']) q[m] = refuse;
    return q;
  };
  client.rpc = (fn, ...args) => viewAs && !VIEW_READ_RPCS.includes(fn) ? refuse() : rpc(fn, ...args);
}

// kind 'student': id is the students row. kind 'coach': id is the staff row.
async function startViewAs(kind, id) {
  if (!me?.isAdmin || viewAs) return;
  let as;
  if (kind === 'student') {
    const s = await sb.from('students').select('*').eq('id', id).single().then(must);
    as = { user: { id: s.user_id, email: s.email || '', user_metadata: { password_set: true } }, roles: [], isStaff: false,
      isCoach: false, isAdmin: false, staffId: null, student: s, firstName: s.first_name, fullName: s.name };
  } else {
    const c = await sb.from('staff').select('id,email,first_name,name,roles').eq('id', id).single().then(must);
    if (!c.roles.includes('coach')) throw new Error(`${c.first_name || 'They'} doesn't have the Coach role.`);
    // Their coach side only: an admin who also coaches is shown as a coach, never with the Users pages.
    as = { user: { id: null, email: c.email, user_metadata: { password_set: true } }, roles: ['coach'], isStaff: true,
      isCoach: true, isAdmin: false, staffId: c.id, student: null, firstName: c.first_name, fullName: c.name || c.email };
  }
  viewAs = { kind, name: as.fullName || as.firstName, back: location.hash, real: me };
  me = as;
  drawViewBar();
  goTo('#/');
}

// Back to the admin, on the page View As started from (go = false: just restore, e.g. on Sign Out).
function endViewAs(go = true) {
  if (!viewAs) return;
  const back = viewAs.back;
  me = viewAs.real;
  viewAs = null;
  drawViewBar();
  if (go) goTo(back);
}

// The bar under the header while View As is on: who, which side, and Exit.
function drawViewBar() {
  const bar = $('#viewBar');
  document.body.classList.toggle('viewing-as', !!viewAs);
  bar.hidden = !viewAs;
  drawMsgBadge();   // the header's Messages button hides while it is on (msgHome)
  if (!viewAs) { bar.innerHTML = ''; return; }
  bar.innerHTML = `<span>Viewing as <b>${esc(viewAs.name)}</b> · ${viewAs.kind === 'student' ? 'Student' : 'Coach'} · Read Only</span>
    <button type="button" class="small" id="viewExit">Exit View As</button>`;
  $('#viewExit').onclick = () => endViewAs();
}
