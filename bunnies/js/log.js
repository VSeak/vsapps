// ---------- Log: everything in one list, newest first, to search and filter ----------
// Filters live in the address (#/log?q=&b=&t=&from=&to=), so a bunny page can link to a filtered view and a refresh keeps them.

const KINDS = { notice: 'Something Off', weight: 'Weights', med: 'Medicines', visit: 'Vet Visits' };

// One entry per weigh-in, visit, medicine start, dose change, stop, Something Off, and the day it got better.
// text is what search looks in.
function logEntries(data) {
  const out = [];
  const add = (b, kind, date, title, detail, edit, extra = '') =>
    out.push({ b, kind, date, title, detail, edit, text: [b.name, title, detail, extra].join(' ').toLowerCase() });
  for (const b of data.bunnies) {
    b.weights.forEach((w, i) => add(b, 'weight', w.on_date, fmtWeight(w.grams), [weightChange(b.weights, i), w.note].filter(Boolean).join(' · '), `weight:${w.id}`, 'weight'));
    b.visits.forEach(v => add(b, 'visit', v.on_date, `Vet visit${v.vet ? ` · ${v.vet}` : ''}`, [v.reason, v.notes].filter(Boolean).join(' · '), `visit:${v.id}`, 'vet'));
    for (const n of b.notices) {
      const area = n.area ? AREAS[n.area] : '';
      add(b, 'notice', n.on_date, n.what, [area, n.better_on ? `Better ${fmtDate(n.better_on)}` : 'Watching', n.notes].filter(Boolean).join(' · '), `notice:${n.id}`, 'something off');
      if (n.better_on) add(b, 'notice', n.better_on, `Better: ${n.what}`, area, `notice:${n.id}`, 'something off');
    }
    for (const m of b.meds) {
      const first = m.doses.at(-1);
      add(b, 'med', m.started_on, `Started ${m.name}`, [m.reason && `For ${m.reason}`, doseText(first), m.notes].filter(Boolean).join(' · '), `med:${m.id}`, 'medicine');
      m.doses.slice(0, -1).forEach(d => add(b, 'med', d.from_date, `${m.name} dose changed`, [doseText(d), d.note].filter(Boolean).join(' · '), `dose:${d.id}`, 'medicine'));
      if (m.stopped_on) add(b, 'med', m.stopped_on, `Stopped ${m.name}`, m.reason ? `For ${m.reason}` : '', `med:${m.id}`, 'medicine');
    }
  }
  return out.sort((a, z) => z.date.localeCompare(a.date) || a.b.name.localeCompare(z.b.name));
}

function filterEntries(list, f) {
  const words = (f.get('q') || '').toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter(e => (!f.get('b') || e.b.id === f.get('b')) && (!f.get('t') || e.kind === f.get('t'))
    && (!f.get('from') || e.date >= f.get('from')) && (!f.get('to') || e.date <= f.get('to'))
    && words.every(w => e.text.includes(w)));
}

// The filtered list as a spreadsheet file (for a new vet, say).
function downloadCsv(list) {
  const cell = s => /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  const rows = [['Date', 'Bunny', 'Type', 'What', 'Details'], ...list.map(e => [e.date, e.b.name, KINDS[e.kind], e.title, e.detail])];
  const url = URL.createObjectURL(new Blob([rows.map(r => r.map(c => cell(String(c ?? ''))).join(',')).join('\r\n')], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href: url, download: `bunny-log-${today()}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function logPage(params) {
  reordering = false;
  const token = ++navToken;
  view(loading);
  const data = await loadAll();
  if (token !== navToken) return;
  const all = logEntries(data);
  const chip = (name, value, label) => `<label class="chip-radio"><input type="radio" name="${name}" value="${value}" ${(params.get(name) || '') === value ? 'checked' : ''}><span>${esc(label)}</span></label>`;
  view(`<div class="page-head"><h1 class="big">Log</h1></div>
    <form class="card filters" id="filters" data-nosave role="search">
      <label class="search">Search<input type="search" name="q" value="${esc(params.get('q'))}" placeholder="Medicine, vet, note…" autocomplete="off"></label>
      <fieldset class="chips"><legend>Bunny</legend>${chip('b', '', 'All')}${data.bunnies.map(b => chip('b', b.id, b.name)).join('')}</fieldset>
      <fieldset class="chips"><legend>Type</legend>${chip('t', '', 'All')}${Object.entries(KINDS).map(([k, l]) => chip('t', k, l)).join('')}</fieldset>
      <div class="two dates">
        <label>From<input type="date" name="from" value="${esc(params.get('from'))}"></label>
        <label>To<input type="date" name="to" value="${esc(params.get('to'))}"></label>
      </div>
      <div class="row between wrap"><p class="muted count" id="count" aria-live="polite"></p>
        <div class="row"><button type="button" class="ghost small" id="clear">Clear Filters</button><button type="button" class="ghost small" id="csv">Download CSV</button></div></div>
    </form>
    <div id="results"></div>`);

  const form = $('#filters');
  let shown = [];
  const draw = () => {
    const f = new FormData(form);
    for (const k of [...f.keys()]) if (!f.get(k)) f.delete(k);
    // Keep the filters in the address without adding a history step (and without the leave check: data-nosave).
    const qs = new URLSearchParams(f).toString();
    history.replaceState(history.state, '', BASE + '#/log' + (qs ? '?' + qs : ''));
    currentHash = location.hash;
    shown = filterEntries(all, f);
    $('#count').textContent = all.length ? `${plural(shown.length, 'entry', 'entries')}${shown.length < all.length ? ` of ${all.length}` : ''}` : '';
    $('#clear').hidden = !qs;
    $('#csv').disabled = !shown.length;
    let month = '';
    $('#results').innerHTML = !all.length ? '<div class="card empty"><p class="muted">Nothing saved yet. Add weights, medicines, and vet visits from Home.</p></div>'
      : !shown.length ? '<div class="card empty"><p class="muted">Nothing matches these filters.</p></div>'
      : `<ol class="log">${shown.map(e => {
        const head = fmtMonth(e.date) !== month ? `<li class="month"><h2>${(month = fmtMonth(e.date))}</h2></li>` : '';
        return `${head}<li><button type="button" class="entry k-${e.kind}" data-edit="${e.edit}">
          <span class="when">${new Date(e.date + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
          <span class="what"><span class="tag">${esc(e.b.name)}</span> <b>${esc(e.title)}</b>${e.detail ? `<span class="detail">${esc(e.detail)}</span>` : ''}</span></button></li>`;
      }).join('')}</ol>`;
  };
  draw();
  form.oninput = form.onchange = draw;
  form.onsubmit = e => { e.preventDefault(); draw(); };
  wireCommon(data);
  const common = app.onclick;
  app.onclick = e => {
    if (e.target.closest('#clear')) { form.reset(); form.querySelectorAll('input').forEach(i => { if (i.type === 'radio') i.checked = !i.value; else i.value = ''; }); return draw(); }
    if (e.target.closest('#csv')) return downloadCsv(shown);
    common(e);
  };
}
