// ---------- Messages (texting between a student and their coach) ----------
// One thread per student (the messages table). A student reads and sends in their own; only their coach reads and
// sends on the coach side. New messages arrive live (Supabase Realtime), the header's Messages button counts unread
// ones, and a device with notifications turned on gets a push (sw.js, supabase/functions/message-push).

const MSG_PAGE = 40;      // messages loaded at a time (Show Earlier loads the next lot)
const MSG_INBOX = 500;    // the newest messages the coach's inbox reads, for each thread's latest
const PUSH_OFF = 'sitstart.pushOff';   // localStorage: Turn Off was tapped on this device, so don't turn back on by itself
const MSG_EMOJI = ['👍', '❤️', '😂', '🎉', '💪', '🔥'];   // the reactions to pick from
const MSG_HOLD = 450;     // ms a finger stays on a message before its menu opens
// Unread messages: mine from my coach (as a student), students[id] from each student I coach.
let msgNew = { mine: 0, students: {} };
let msgChan = null, msgFor = null;   // the live channel, and whose sign-in it is for
let msgCtx = null;                   // the open thread: { sid, own, name, list, more, canRead, canSend, quotes, replyTo }

// Where the header's Messages button goes: a coach's inbox, a student's own thread (under My Training for staff who
// are also students but don't coach), or nowhere for admin-only staff.
const msgHome = () => !me || viewAs ? null : me.isCoach ? '#/messages' : me.isStaff ? (me.student ? '#/me/messages' : null)
  : me.student ? '#/messages' : null;
const myThread = () => me.isStaff ? '#/me/messages' : '#/messages';
const msgCount = () => msgNew.mine + Object.values(msgNew.students).reduce((a, b) => a + b, 0);


// The unread counts, from the unread rows the database lets this person read (so no errors before the table exists).
async function loadUnread() {
  if (!me) return;
  const { data } = await sb.from('messages').select('student_id,from_coach').is('read_at', null);
  const n = { mine: 0, students: {} }, own = me?.student?.id;
  for (const r of data || []) {
    if (r.from_coach) { if (r.student_id === own) n.mine++; }
    else if (r.student_id !== own) n.students[r.student_id] = (n.students[r.student_id] || 0) + 1;
  }
  msgNew = n;
  drawMsgBadge();
}

// The header button's red count, the home screen icon's badge, and every [data-msg-n] on the page
// ("all", "mine" or a student's id), hidden at zero.
function drawMsgBadge() {
  const a = $('#msgLink'), href = msgHome(), n = href ? msgCount() : 0;
  a.hidden = !href;
  if (href) a.href = href;
  a.setAttribute('aria-label', n ? `Messages, ${n} unread` : 'Messages');
  const b = $('.badge', a);
  b.hidden = !n;
  b.textContent = n > 99 ? '99+' : n;
  try { n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.(); } catch {}
  for (const el of document.querySelectorAll('[data-msg-n]')) {
    const k = el.dataset.msgN, v = k === 'all' ? n : k === 'mine' ? msgNew.mine : msgNew.students[k] || 0;
    el.hidden = !v;
    el.textContent = v;
  }
}

// After sign-in (loadMe): count unread, listen for new messages, and keep this device's notifications going.
function msgStart() {
  if (!msgHome()) return msgStop();
  if (msgFor !== me.user.id) {
    msgStop();
    msgFor = me.user.id;
    msgChan = sb.channel('messages').on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, msgEvent).subscribe();
    if (pushOK()) pushOn().catch(() => {});
  }
  loadUnread();
}
function msgStop() {
  if (msgChan) sb.removeChannel(msgChan);
  msgChan = msgFor = msgCtx = null;
  msgNew = { mine: 0, students: {} };
  drawMsgBadge();
}

// A message was added, read or deleted somewhere: recount, and bring the open thread or inbox up to date.
let msgTimer;
function msgSoon() {
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => { loadUnread(); if ($('#msgInbox')) adminMessages(true); }, 400);
}
function msgEvent(p) {
  msgSoon();
  const c = $('#msgThread') && msgCtx, gone = p.eventType === 'DELETE' && p.old?.id;
  // A new message for me while I'm somewhere else in the app: say so on the page (sw.js shows no notification
  // while the app is on screen).
  const m = p.eventType === 'INSERT' && p.new;
  if (m && m.author_id !== me?.user.id && c?.sid !== m.student_id && !document.hidden) {
    if (m.from_coach) flash(`New message from ${m.author_name || 'your coach'}.`);
    else sb.from('students').select('name').eq('id', m.student_id).maybeSingle()
      .then(r => flash(`New message from ${r.data?.name || 'a student'}.`));
  }
  if (!c) return;
  if (gone) {
    if (c.list.some(m => m.id === gone)) { msgDrop(gone); msgDraw(); }
  } else if (p.new?.student_id === c.sid && (p.new.coach_id ?? null) === c.cid) { msgPut(p.new); msgDraw(); msgRead(); }
}
// A phone pauses the page in the background, so catch up when it comes back.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !me || !msgFor) return;
  msgSoon();
  const c = $('#msgThread') && msgCtx;
  if (!c) return;
  const page = await msgFetch(c.sid, c.cid).catch(() => null);
  if (!page || c !== msgCtx) return;
  const first = page.rows[0]?.created_at;
  c.list = [...c.list.filter(m => first && m.created_at < first), ...page.rows];
  msgDraw();
  msgRead();
});

// ---------- A thread ----------

// The newest MSG_PAGE messages (before a time, for Show Earlier), oldest first. more: there are older ones.
// cid: the coach whose thread it is (null: one whose coach is gone).
async function msgFetch(sid, cid, before) {
  let q = sb.from('messages').select('*').eq('student_id', sid);
  q = cid ? q.eq('coach_id', cid) : q.is('coach_id', null);
  if (before) q = q.lt('created_at', before);
  q = q.order('created_at', { ascending: false }).limit(MSG_PAGE + 1);
  const rows = await q.then(must);
  return { more: rows.length > MSG_PAGE, rows: rows.slice(0, MSG_PAGE).reverse() };
}
function msgPut(row) {
  const list = msgCtx.list, i = list.findIndex(m => m.id === row.id);
  if (i >= 0) list[i] = row;
  else { list.push(row); list.sort((a, b) => a.created_at.localeCompare(b.created_at)); }
}
// A deleted message leaves the thread, and replies to it lose their quote (as the database does).
function msgDrop(id) {
  const c = msgCtx;
  c.list = c.list.filter(m => m.id !== id);
  c.list.forEach(m => { if (m.reply_to === id) m.reply_to = null; });
}
// Who wrote a message, to the reader, and its text on one line (for a quote).
const msgWho = m => m.author_id === me.user.id ? 'You' : m.from_coach ? m.author_name || 'Coach' : msgCtx.name;
const msgSnip = s => s.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 140);

const msgTime = t => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
// Today, Yesterday, or "Wed, Oct 1" (with the year when it isn't this one).
function msgDay(t) {
  const d = new Date(t), now = new Date(), mid = x => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const ago = Math.round((mid(now) - mid(d)) / 864e5);
  return ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric',
    ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
}

// Bubbles like the plan notes: the reader's own on the right. A day line starts each day. The last of your own
// messages the other side has seen says Read. A reply quotes the message it answers on top (tap it to go there),
// and reactions are chips under the text (yours outlined; tap one to add or remove yours). More opens the message's
// menu with a mouse or keyboard; on a phone, press and hold does (msgHold).
function msgListHTML() {
  const { list, more, own, quotes } = msgCtx, mine = m => m.author_id === me.user.id;
  const lastRead = list.findLast(m => mine(m) && m.read_at)?.id, shown = new Map(list.map(m => [m.id, m]));
  let prev = '';
  return (more ? '<div class="msg-more"><button type="button" class="small" data-msg-more>Show Earlier</button></div>' : '')
    + (list.map(m => {
      const d = msgDay(m.created_at), head = d !== prev ? `<p class="msg-day">${d}</p>` : '';
      prev = d;
      const q = m.reply_to && (shown.get(m.reply_to) || quotes[m.reply_to]);
      const qText = q && `<b>${esc(msgWho(q))}</b>${esc(msgSnip(q.body))}`;
      const quote = !q ? '' : shown.has(q.id) ? `<button type="button" class="msg-quote" data-msg-to="${q.id}">${qText}</button>`
        : `<div class="msg-quote">${qText}</div>`;
      const by = {};
      for (const [who, e] of Object.entries(m.reactions || {})) (by[e] ||= []).push(who);
      const chips = Object.entries(by).map(([e, who]) => { const on = who.includes(me.user.id);
        return `<button type="button" class="msg-rx${on ? ' on' : ''}" data-rx="${esc(e)}" data-rx-msg="${m.id}" aria-pressed="${on}">${esc(e)}${who.length > 1 ? ` ${who.length}` : ''}</button>`; }).join('');
      return `${head}<div class="note msg${mine(m) ? ' mine' : ''}" data-msg="${m.id}">${quote}<p>${para(m.body)}</p>${chips ? `<div class="msg-rxs">${chips}</div>` : ''}
        <div class="note-meta">${m.from_coach && !mine(m) ? `${esc(m.author_name || 'Coach')} · ` : ''}${msgTime(m.created_at)}${m.id === lastRead ? ' · Read' : ''}<span class="msg-act"> · <button type="button" class="link" data-msg-menu="${m.id}">More</button></span></div></div>`;
    }).join('') || `<p class="muted msg-none">No messages yet.${own ? ' Say hi, or ask your coach a question.' : ''}</p>`);
}
// Redraws the bubbles, which scroll inside the card (so a long thread never makes a long page). Stays at the newest message if the reader was there (or toEnd), so a new one is in view.
function msgDraw(toEnd = false) {
  const box = $('#msgList');
  if (!box || !msgCtx) return;
  const atEnd = toEnd || box.scrollTop + box.clientHeight >= box.scrollHeight - 80;
  box.innerHTML = msgListHTML();
  if (atEnd) box.scrollTop = box.scrollHeight;
  msgReplyDraw();
  msgQuotes();
}
// Replies to a message further back than the ones loaded: reads those once, so their quotes can show.
async function msgQuotes() {
  const c = msgCtx;
  const need = [...new Set(c.list.map(m => m.reply_to).filter(id => id && !(id in c.quotes) && !c.list.some(m => m.id === id)))];
  if (!need.length) return;
  need.forEach(id => { c.quotes[id] = null; });
  const { data } = await sb.from('messages').select('id,author_id,from_coach,author_name,body').in('id', need);
  if (c !== msgCtx || !data?.length) return;
  for (const r of data) c.quotes[r.id] = r;
  msgDraw();
}
// The "Replying to …" line over the box to type in, while a reply is being written.
function msgReplyDraw() {
  const bar = $('#msgReply'), c = msgCtx;
  if (!bar || !c) return;
  const m = c.list.find(x => x.id === c.replyTo);
  if (!m) c.replyTo = null;
  bar.hidden = !m;
  bar.innerHTML = !m ? '' : `<span><b>Replying to ${esc(msgWho(m) === 'You' ? 'Yourself' : msgWho(m))}</b>${esc(msgSnip(m.body))}</span>
    <button type="button" class="link" data-reply-x>Cancel</button>`;
}

// ---------- A message's menu: reactions, Reply, Copy, and Delete on your own ----------
// Press and hold a message on a phone, like a texting app (the user asked); right-click or More with a mouse.
// One reaction a person per message: picking yours again takes it off (react_to_message).
const msgMenu = Object.assign(document.createElement('dialog'), { id: 'msgMenu', className: 'msg-menu' });
msgMenu.setAttribute('aria-label', 'Message');
document.body.append(msgMenu);
let msgMenuAt = 0;

function openMsgMenu(id) {
  const m = msgCtx?.list.find(x => x.id === id);
  if (!m || msgMenu.open) return;
  const mine = m.reactions?.[me.user.id];
  msgMenu.dataset.id = id;
  msgMenu.innerHTML = `<div class="msg-menu-in"><p class="msg-menu-text">${esc(msgSnip(m.body))}</p>
    <div class="msg-emojis">${MSG_EMOJI.map(e => `<button type="button" data-rx="${e}" aria-pressed="${e === mine}"${e === mine ? ' class="on"' : ''}>${e}</button>`).join('')}</div>
    <div class="msg-menu-acts">${msgCtx.canSend ? '<button type="button" data-do="reply">Reply</button>' : ''}<button type="button" data-do="copy">Copy</button>${
      m.author_id === me.user.id ? '<button type="button" class="danger" data-do="delete">Delete</button>' : ''}</div></div>`;
  msgMenuAt = Date.now();
  msgMenu.showModal();
}
msgMenu.addEventListener('click', e => {
  // Outside the menu closes it (but not the finger lifting from the press that opened it).
  if (e.target === msgMenu) { if (Date.now() - msgMenuAt > 400) msgMenu.close(); return; }
  const id = msgMenu.dataset.id, rx = e.target.closest('[data-rx]'), act = e.target.closest('[data-do]')?.dataset.do;
  if (!rx && !act) return;
  msgMenu.close();
  const m = msgCtx?.list.find(x => x.id === id);
  if (!m) return;
  if (rx) msgReact(id, rx.dataset.rx);
  else if (act === 'copy') Promise.resolve().then(() => navigator.clipboard.writeText(m.body.replace(/\*\*/g, '')))
    .then(() => flash('Copied.'), () => flash("Couldn't copy the message.", 'error'));
  else if (act === 'reply') { msgCtx.replyTo = id; msgReplyDraw(); $('#msgForm textarea')?.focus(); }
  else if (act === 'delete') msgDelete(id);
});

async function msgDelete(id) {
  if (!await ask({ title: 'Delete This Message?', body: "<p>It's removed for both of you. This can't be undone.</p>", ok: 'Delete', warn: true })) return;
  try {
    must(await sb.from('messages').delete().eq('id', id));
    if (msgCtx?.list.some(m => m.id === id)) { msgDrop(id); msgDraw(); }
  } catch (e) { flash(msgOf(e), 'error'); }
}

async function msgReact(id, emoji) {
  const m = msgCtx?.list.find(x => x.id === id);
  if (!m) return;
  try {
    const r = must(await sb.rpc('react_to_message', { p_message: id, p_emoji: m.reactions?.[me.user.id] === emoji ? '' : emoji }));
    const now = msgCtx?.list.find(x => x.id === id);
    if (now && r) { now.reactions = r; msgDraw(); }
  } catch (e) { flash(msgOf(e), 'error'); }
}

// Press and hold on a message opens its menu. Moving (a scroll) or lifting first calls it off, the tap that would
// follow the hold is swallowed, and links and buttons inside a message keep their own press.
function msgHold(box) {
  let timer, x = 0, y = 0, held = false;
  const stop = () => clearTimeout(timer);
  box.addEventListener('pointerdown', e => {
    stop();
    held = false;
    const b = e.pointerType !== 'mouse' && !e.target.closest('button, a') && e.target.closest('.msg[data-msg]');
    if (!b) return;
    x = e.clientX; y = e.clientY;
    timer = setTimeout(() => { held = true; try { navigator.vibrate?.(10); } catch {} openMsgMenu(b.dataset.msg); }, MSG_HOLD);
  });
  box.addEventListener('pointermove', e => { if (Math.hypot(e.clientX - x, e.clientY - y) > 10) stop(); });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave', 'scroll']) box.addEventListener(t, stop, { passive: true });
  box.addEventListener('contextmenu', e => {
    const b = !e.target.closest('a') && e.target.closest('.msg[data-msg]');
    if (!b) return;
    e.preventDefault();   // ours instead of the browser's (a phone's press and hold asks for it too)
    openMsgMenu(b.dataset.msg);
  });
  box.addEventListener('click', e => { if (held) { held = false; e.preventDefault(); e.stopPropagation(); } }, true);
}
// Marks the other side's messages read once they are on screen (not while the page is in the background).
async function msgRead() {
  const c = msgCtx, theirs = m => !m.read_at && m.from_coach === c.own;
  if (!c || !c.canRead || !$('#msgThread') || document.hidden || !c.list.some(theirs)) return;
  const { error } = await sb.rpc('mark_messages_read', { p_student: c.sid, p_coach: c.cid });
  if (error) return;
  const now = new Date().toISOString();
  c.list.forEach(m => { if (theirs(m)) m.read_at = now; });
  loadUnread();
}

// A student's thread: their own (own, at #/messages or #/me/messages) or, for their coach, #/messages/<student id>.
// fromStudent: opened from the student page's Messages card (#/student/<id>/messages), so the trail and Back lead
// back there instead of to the inbox (the user asked).
// One thread per student and coach (messages.coach_id; the user asked, for privacy: a new coach starts empty). A coach
// only ever sees their own thread with the student. A student's page opens on their current coach's thread (pick:
// another coach's id, from the tabs), with a tab per coach once they have messages with more than one; an earlier
// coach's thread can be read but not added to, on either side.
async function msgThread(sid, fromStudent = false, pick) {
  const t = ++navToken;
  const own = !!me.student && sid === me.student.id;
  view(loading);
  // The thread to read is known before the student's row arrives, bar a coach change since sign-in (then read again).
  const guess = !own ? me.staffId : pick !== undefined ? pick : me.student.coach_id || null;
  const [s, first, threads, coaches] = await Promise.all([
    // A coach can't read a student they no longer coach, but keeps their own old thread: my_thread_students() names it.
    (own ? sb.from('students').select('*') : sb.rpc('my_thread_students')).eq('id', sid).maybeSingle().then(must),
    msgFetch(sid, guess),
    own ? sb.rpc('message_threads', { p_student: sid }).then(must) : [],
    own ? sb.rpc('coaches_of', { p_id: sid }).then(must) : [],
  ]);
  if (t !== navToken) return;
  if (!s) return redirect(own ? '#/' : '#/messages');
  const cid = !own ? me.staffId : pick !== undefined ? pick : s.coach_id || threads[0]?.coach_id || null;
  const page = cid === guess ? first : await msgFetch(sid, cid);
  if (t !== navToken) return;
  const p = pro(s.pronouns), coach = coaches.find(c => c.is_current);
  // The student's threads, their coach's first (even before its first message).
  const tabs = !own ? [] : [...(s.coach_id && !threads.some(x => x.coach_id === s.coach_id) ? [{ coach_id: s.coach_id, coach_name: coach?.name || '' }] : []),
    ...threads].sort((a, b) => (b.coach_id === s.coach_id) - (a.coach_id === s.coach_id));
  const withName = tabs.find(x => x.coach_id === cid)?.coach_name || coaches.find(c => c.staff_id === cid)?.name || '';
  const canSend = own ? !!s.coach_id && cid === s.coach_id : me.isCoach && s.coach_id === me.staffId && !isSelf(s);
  msgCtx = { sid, cid, own, name: s.first_name, list: page.rows, more: page.more, canRead: true, canSend, quotes: {}, replyTo: null };
  const why = !own ? `Only ${esc(s.first_name)}'s coach can message ${p.them}.`
    : s.coach_id ? `${esc(withName || 'This coach')} isn't your coach anymore, so this conversation is closed.`
    : "You don't have a coach right now, so there's nobody to message.";

  view(`${crumbs(own ? [['Home', '#/'], ...(me.isStaff ? [['My Training', '#/me']] : []), ['Messages']]
      : fromStudent ? [['Home', '#/'], ['Students', '#/students'], [s.name, '#/student/' + sid], ['Messages']]
      : [['Home', '#/'], ['Messages', '#/messages'], [s.name]])}
    <div class="page-head"><div>${own ? `<h1>${esc(withName || (page.rows.length ? 'Former Coach' : 'Messages'))}</h1>`
      : `<h1>${namePro(s.name, s.pronouns)}</h1>`}</div>
      ${own || fromStudent ? '' : `<a class="fill" href="#/student/${sid}">Open Student Page</a>`}</div>
    ${tabs.length > 1 ? `<div class="tabs msg-threads" role="tablist" aria-label="Conversations">${tabs.map(x =>
      `<button type="button" role="tab" aria-selected="${x.coach_id === cid}" data-msg-with="${x.coach_id || ''}">${esc(x.coach_name || 'Former Coach')}</button>`).join('')}</div>` : ''}
    <section class="card msg-card" id="msgThread">
      <div id="pushBox"></div>
      <div id="msgList" class="msg-list"></div>
      ${canSend ? `<form id="msgForm" class="msg-form"><div id="msgReply" class="msg-reply" hidden></div>
        <textarea name="body" rows="1" maxlength="4000" data-grow aria-label="Message"
          placeholder="Message ${own ? (coach ? esc(coach.name.split(' ')[0]) : 'your coach') : esc(s.first_name)}…"></textarea>
        <button class="fill">Send</button></form>` : `<p class="muted msg-why">${why}</p>`}
    </section>`);
  msgDraw(true);
  msgRead();
  drawPushBox(own ? 'your coach' : 'a student');
  msgHold($('#msgList'));
  const threadTabs = $('.msg-threads');
  if (threadTabs) threadTabs.onclick = e => {
    const b = e.target.closest('[data-msg-with]');
    if (b && b.getAttribute('aria-selected') !== 'true') msgThread(sid, fromStudent, b.dataset.msgWith || null);
  };

  $('#msgThread').onclick = async e => {
    const rx = e.target.closest('[data-rx-msg]');
    if (rx) return msgReact(rx.dataset.rxMsg, rx.dataset.rx);
    const menu = e.target.closest('[data-msg-menu]');
    if (menu) return openMsgMenu(menu.dataset.msgMenu);
    const to = e.target.closest('[data-msg-to]');
    if (to) {
      const el = $(`#msgList [data-msg="${to.dataset.msgTo}"]`);
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.classList.add('spot');
      return el.addEventListener('animationend', () => el.classList.remove('spot'), { once: true });
    }
    if (e.target.closest('[data-reply-x]')) { msgCtx.replyTo = null; return msgReplyDraw(); }
    const more = e.target.closest('[data-msg-more]');
    if (more) busy(more, async () => {
      const c = msgCtx, box = $('#msgList'), was = box.scrollHeight;
      const older = await msgFetch(sid, c.cid, c.list[0].created_at);
      if (c !== msgCtx) return;
      c.list = [...older.rows, ...c.list];
      c.more = older.more;
      msgDraw();
      box.scrollTop = box.scrollHeight - was;   // the message that was on top stays put
    });
  };

  const form = $('#msgForm');
  if (!form) return;
  form.onsubmit = e => {
    e.preventDefault();
    const box = form.elements.body, body = box.value.trim(), send = form.querySelector('button');
    if (send.disabled) return;   // Enter again while the last one is still going
    if (!body) return box.focus();
    busy(send, async () => {
      const reply = msgCtx?.sid === sid && msgCtx.replyTo;
      const m = await sb.from('messages').insert({ student_id: sid, body, from_coach: !own, ...(reply && { reply_to: reply }) }).select().single().then(must);
      box.value = '';
      grow(box);
      if (msgCtx?.sid === sid && msgCtx.cid === m.coach_id) { msgCtx.replyTo = null; msgPut(m); msgDraw(true); }
      box.focus();
      // The other side's notification. It only works once push is set up (SETUP.md), and never holds up the page.
      // A device the push service turned down goes to the error log, so a missing notification can be traced.
      if (CONFIG.vapidKey) sb.functions.invoke('message-push', { body: { id: m.id } }).then(({ data, error }) => {
        console.info('message-push', data, error ?? '');
        if (error) return logError('error', 'Push: ' + (error.message || error), error.context?.status ?? '');
        // kind 'error': app_errors only allows 'error' and 'slow', so a 'push' row was refused and never showed up.
        if (data?.failed?.length) logError('error', 'Push: a notification was not accepted', JSON.stringify(data.failed));
        else if (data?.error) logError('error', 'Push: ' + data.error);
      }).catch(() => {});
    });
  };
  // Tapping Send leaves the focus in the box, so a phone's keyboard stays up instead of dropping and coming back.
  form.querySelector('button').onmousedown = e => e.preventDefault();
  // Enter sends with a keyboard (Shift+Enter for a new line); on a phone Enter is a new line and Send sends.
  form.elements.body.onkeydown = e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || touch.matches) return;
    e.preventDefault();
    form.requestSubmit();
  };
}

// ---------- The coach's inbox ----------

// #/messages for a coach: a row per student they can message, the latest message first, then the rest A to Z.
// again: a quiet redraw when a message arrives.
async function adminMessages(again = false) {
  const t = again ? navToken : ++navToken;
  if (!again) view(loading);
  const [students, rows] = await Promise.all([
    sb.rpc('my_thread_students').then(must),   // their students and anyone they have an old thread with
    sb.from('messages').select('student_id,from_coach,author_id,body,created_at').order('created_at', { ascending: false }).limit(MSG_INBOX).then(must),
  ]);
  if (t !== navToken || (again && !$('#msgInbox'))) return;
  const last = {};
  for (const r of rows) last[r.student_id] ??= r;
  const mine = students.filter(s => !isSelf(s) && (last[s.id] || (canCoach(s) && s.coach_id && !s.training_ended_at)))
    .sort((a, b) => (last[b.id]?.created_at || '').localeCompare(last[a.id]?.created_at || '') || a.name.localeCompare(b.name));
  const row = (href, name, m, key, you) => `<a class="person msg-row" href="${href}"><span class="ini">${initials(name)}</span>
    <span class="person-body"><span class="row between"><b>${esc(name)}</b>${m ? `<span class="muted msg-when">${msgDay(m.created_at) === 'Today' ? msgTime(m.created_at) : msgDay(m.created_at)}</span>` : ''}</span>
      <span class="person-sub msg-prev${m ? '' : ' blank'}">${m ? (you(m) ? 'You: ' : '') + esc(m.body.replace(/\*\*/g, '')) : 'No messages yet'}</span></span>
    <span class="msg-n" data-msg-n="${key}" hidden></span></a>`;
  const own = me.student && last[me.student.id] !== undefined || me.student?.coach_id
    ? row('#/me/messages', 'Your Coach', last[me.student.id], 'mine', m => !m.from_coach) : '';
  view(`${crumbs([['Home', '#/'], ['Messages']])}
    <div class="page-head"><h1>Messages</h1></div>
    <div id="msgInbox" class="msg-inbox"><div id="pushBox"></div>
      <div class="people">${own}${mine.map(s => row('#/messages/' + s.id, s.name, last[s.id], s.id, m => m.from_coach)).join('')}</div>
      ${own || mine.length ? '' : '<p class="muted">You\'re not coaching anyone yet, so there is nobody to message.</p>'}
    </div>`, { keepScroll: again });
  drawMsgBadge();
  drawPushBox('a student');
}

// The Messages card on a student's home page, and on the coach's student page (key: 'mine' or the student's id).
// The count is filled in as the card is drawn; drawMsgBadge keeps it right after that.
// off: grayed out, for a student with no coach (the user asked). It still opens, so earlier messages can be read.
function msgCardHTML(href, blurb, key, off = false) {
  const n = key === 'mine' ? msgNew.mine : msgNew.students[key] || 0;
  return `<a class="card tile msg-tile${off ? ' off' : ''}" id="msgCard" href="${href}">
    <div><h2>Messages</h2><p class="muted">${blurb}</p></div><span class="msg-n" data-msg-n="${key}"${n ? '' : ' hidden'}>${n}</span>${ICON_ARROW}</a>`;
}

// ---------- Push notifications ----------
// A service worker (sw.js: it shows notifications and keeps pages fresh, storing nothing) and the browser's push address, saved
// in push_subscriptions. Off until CONFIG.vapidKey is set. iPhones only allow it for an app on the home screen.

const pushOK = () => !!CONFIG.vapidKey && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const pushWasOff = () => { try { return !!localStorage.getItem(PUSH_OFF); } catch { return false; } };

// Saves this device's push address for the signed-in person. asked: from the Turn On button, so the browser may show
// its permission box (it must be the first thing the tap does). Otherwise it only refreshes one already allowed.
async function pushOn(asked = false) {
  if (!pushOK() || !me) return false;
  if (!asked && (Notification.permission !== 'granted' || pushWasOff())) return false;
  if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') return false;
  try { localStorage.removeItem(PUSH_OFF); } catch {}
  await navigator.serviceWorker.register('sw.js');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // Made with an older key: start again with this one.
  if (sub && sub.options.applicationServerKey && b64u(sub.options.applicationServerKey) !== CONFIG.vapidKey) { await sub.unsubscribe(); sub = null; }
  const save = async () => {
    sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(CONFIG.vapidKey) });
    const j = sub.toJSON();
    return must(await sb.rpc('save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_agent: navigator.userAgent }));
  };
  // False: the push service already turned this address down (push_dead), though the browser still hands it out.
  // Throw it away and save a new one, once.
  if (await save() === false) { await sub.unsubscribe(); sub = null; await save(); }
  return true;
}
const pushSub = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
// Turn Off: this device stops for good (until Turn On). Sign Out (forget: false): it stops for this person, and
// starts again by itself when they sign back in.
async function pushOff(forget = true) {
  if (!pushOK()) return;
  if (forget) try { localStorage.setItem(PUSH_OFF, '1'); } catch {}
  const sub = await pushSub();
  if (!sub) return;
  await sb.rpc('drop_push_subscription', { p_endpoint: sub.endpoint });
  if (forget) await sub.unsubscribe();
}
async function pushState() {
  if (!CONFIG.vapidKey) return 'none';
  if (!pushOK()) return /iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone ? 'ios' : 'none';
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && await pushSub() ? 'on' : 'off';
}
// The notifications line at the top of a thread or the inbox (#pushBox). who: "your coach" or "a student".
// Nothing once they are on (the user asked for that line and its Turn Off to go): the phone's or browser's own
// settings turn them off.
async function drawPushBox(who) {
  const state = await pushState().catch(() => 'none'), box = $('#pushBox');
  if (!box) return;
  box.innerHTML = state === 'off' ? `<div class="push-box"><span>Get a notification on this device when ${who} messages you.</span>
      <button type="button" class="primary small" data-push="on">Turn On Notifications</button></div>`
    : state === 'blocked' ? '<p class="hint push-hint">Notifications are blocked for this site. Allow them in your browser or phone settings to get one when a message arrives.</p>'
    : state === 'ios' ? `<p class="hint push-hint">To get notifications on an iPhone, install the app first: tap Share ${SHARE_ICON} then <b>Add to Home Screen</b>, and open it from there.</p>`
    : '';
  box.onclick = e => {
    const b = e.target.closest('[data-push]');
    if (b) busy(b, async () => {
      if (b.dataset.push === 'off') await pushOff();
      else if (!await pushOn(true)) flash('Notifications weren\'t allowed, so they stay off.', 'error');
      await drawPushBox(who);
    });
  };
}
// Registered on every load, with or without notifications: sw.js also keeps the app on its newest version.
navigator.serviceWorker?.register('sw.js').catch(() => {});
// Tapping a notification while the app is open: the service worker says which thread to show.
navigator.serviceWorker?.addEventListener('message', e => {
  if (typeof e.data?.go === 'string' && e.data.go.startsWith('#/')) location.hash = e.data.go;
});
