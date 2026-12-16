// ---------- Home: a card per bunny. Bunny page: their medicines, weight, and vet visits ----------

const BUN = '<svg class="bun" viewBox="0 -1 32 32" aria-hidden="true"><g transform="translate(12.6 14) scale(1.2 1.15) translate(-12.6 -14)"><path class="spot" d="M11.5 14C9 9.5 8.3 3.6 10.6 3.1c2.4-.5 4 5.6 4.1 10.4z"/><path class="ear-in" d="M12.4 12.6C11 9.3 10.6 5.3 11.3 5.1c.8-.2 1.8 3.8 2 7.3z"/></g><g transform="translate(19.4 14) scale(1.2 1.15) translate(-19.4 -14)"><path class="spot" d="M20.5 14c2.5-4.5 3.2-10.4.9-10.9-2.4-.5-4 5.6-4.1 10.4z"/><path class="ear-in" d="M19.6 12.6c1.4-3.3 1.8-7.3 1.1-7.5-.8-.2-1.8 3.8-2 7.3z"/></g><ellipse class="fur" cx="16" cy="20" rx="9" ry="8"/><ellipse class="spot" cx="12.3" cy="18.7" rx="2.4" ry="2"/><ellipse class="spot" cx="19.7" cy="18.7" rx="2.4" ry="2"/><circle class="fur" cx="12.9" cy="18.1" r=".55"/><circle class="fur" cx="20.3" cy="18.1" r=".55"/><path class="nose" d="M14.9 22h2.2L16 23.3z"/></svg>';

// The quick-add buttons used on both pages. data-add = weight, visit, med, or notice; the page passes its bunny, if any.
const addButtons = () => `<div class="row wrap adds">
  <button type="button" class="fill" data-add="weight">+ Weight</button>
  <button type="button" class="fill" data-add="med">+ Medicine</button>
  <button type="button" class="fill" data-add="visit">+ Vet Visit</button>
  <button type="button" class="fill off" data-add="notice">+ Something Off</button></div>`;

// Wires the buttons every page shares: the adds, unit chips, and edits by data-edit="kind:id".
function wireCommon(data, bunnyId = null) {
  app.onclick = async e => {
    const b = e.target.closest('button, [data-edit]');
    if (!b) return;
    if (b.dataset.unit) { setUnit(b.dataset.unit); return redraw(); }
    let saved = false;
    await busy(b, async () => {
      const [kind, id] = (b.dataset.edit || '').split(':');
      if (b.dataset.add === 'weight') saved = await weightDialog(data, { bunnyId });
      else if (b.dataset.add === 'visit') saved = await visitDialog(data, { bunnyId });
      else if (b.dataset.add === 'med') saved = await newMedDialog(data, bunnyId);
      else if (b.dataset.add === 'bunny') saved = await bunnyDialog(data);
      else if (b.dataset.add === 'notice') saved = await noticeDialog(data, { bunnyId });
      else if (kind === 'notice') saved = await noticeDialog(data, { row: allOf(data, 'notices').find(n => n.id === id) });
      else if (kind === 'better') saved = await betterDialog(data, allOf(data, 'notices').find(n => n.id === id));
      else if (kind === 'bunny') saved = await bunnyDialog(data, data.byId.get(id));
      else if (kind === 'weight') saved = await weightDialog(data, { row: allOf(data, 'weights').find(w => w.id === id) });
      else if (kind === 'visit') saved = await visitDialog(data, { row: allOf(data, 'visits').find(v => v.id === id) });
      else if (kind === 'med') saved = await editMedDialog(data.medById.get(id));
      else if (kind === 'newdose') saved = await doseDialog(data.medById.get(id));
      else if (kind === 'dose') { const med = [...data.medById.values()].find(m => m.doses.some(d => d.id === id)); saved = await doseDialog(med, med.doses.find(d => d.id === id)); }
    });
    if (saved) redraw();
  };
}
const allOf = (data, key) => data.bunnies.flatMap(b => b[key]);

// Reorder mode on Home: the cards show Up/Down instead of opening. Leaving Home ends it.
let reordering = false;

function noLiving(data) {
  if (data.living.length) return '';
  return `<div class="card empty">${BUN}<h2>${data.bunnies.length ? 'No bunnies here now' : 'Add your bunnies to start'}</h2>
    <p class="muted">Then add their medicines, weights, and vet visits.</p><button type="button" class="fill" data-add="bunny">Add Bunny</button></div>`;
}

async function homePage() {
  const token = ++navToken;
  view(loading);
  const data = await loadAll();
  if (token !== navToken) return;
  const gone = data.bunnies.filter(b => b.gone_on);
  if (data.living.length < 2) reordering = false;
  const card = (b, i) => {
    const w = b.weights[0], v = b.visits[0], meds = b.meds.filter(m => !m.stopped_on), open = b.notices.filter(n => !n.better_on);
    // Reordering: the card stops being a link and shows move buttons instead.
    const tag = reordering ? 'div' : 'a';
    return `<${tag} class="card bunny-card${reordering ? ' moving' : ''}" ${reordering ? '' : `href="#/bunny/${b.id}"`}>
      <div class="bunny-head">${BUN}<div><h2>${esc(b.name)}</h2>${b.born ? `<span class="muted">${age(b.born)} old</span>` : ''}</div>${reordering
        ? `<div class="row push-right"><button type="button" class="ghost small" data-move="${i}:-1" ${i ? '' : 'disabled'} aria-label="Move ${esc(b.name)} up">↑ Up</button>
           <button type="button" class="ghost small" data-move="${i}:1" ${i < data.living.length - 1 ? '' : 'disabled'} aria-label="Move ${esc(b.name)} down">↓ Down</button></div>`
        : '<span class="go" aria-hidden="true">›</span>'}</div>
      <dl class="facts">
        ${open.length ? `<div class="watching"><dt>Watching</dt><dd><ul class="plain">${open.map(n => `<li><b>${esc(n.what)}</b> <span class="muted">since ${fmtDate(n.on_date)}</span></li>`).join('')}</ul></dd></div>` : ''}
        <div><dt>Weight</dt><dd>${w ? `<b>${fmtWeight(w.grams)}</b> <span class="muted">${weightChange(b.weights, 0) ? weightChange(b.weights, 0) + ' · ' : ''}${fmtDate(w.on_date)}</span>` : '<span class="muted">Not weighed yet</span>'}</dd></div>
        <div><dt>Medicines</dt><dd>${meds.length ? `<ul class="plain">${meds.map(m => `<li><b>${esc(m.name)}</b> <span class="muted">${esc(doseText(m.dose))}</span></li>`).join('')}</ul>` : '<span class="muted">None now</span>'}</dd></div>
        <div><dt>Last Vet Visit</dt><dd>${v ? `<b>${fmtDate(v.on_date)}</b>${v.reason ? ` <span class="muted">${esc(v.reason)}</span>` : ''}` : '<span class="muted">None yet</span>'}</dd></div>
      </dl></${tag}>`;
  };
  view(`<div class="page-head row between wrap"><h1 class="big">Bunnies</h1>${data.living.length && !reordering ? addButtons() : ''}</div>
    ${noLiving(data)}
    ${reordering ? '<p class="hint">Move the bunnies into the order you want. It saves as you go.</p>' : ''}
    <div class="bunny-grid">${data.living.map(card).join('')}</div>
    ${data.living.length ? `<p class="add-bunny row">${reordering ? '<button type="button" class="fill small" data-reorder="done">Done</button>'
      : `<button type="button" class="ghost small" data-add="bunny">+ Add Bunny</button>${data.living.length > 1 ? '<button type="button" class="ghost small" data-reorder="start">Reorder</button>' : ''}`}</p>` : ''}
    ${gone.length ? `<h2 class="section">Remembered</h2><ul class="plain gone">${gone.map(b =>
      `<li><a href="#/bunny/${b.id}">${esc(b.name)}</a> <span class="muted">${b.born ? `${fmtDate(b.born)} – ` : ''}${fmtDate(b.gone_on)}</span></li>`).join('')}</ul>` : ''}`);
  wireCommon(data);
  const common = app.onclick;
  app.onclick = e => {
    const r = e.target.closest('[data-reorder]'), m = e.target.closest('[data-move]');
    if (r) { reordering = r.dataset.reorder === 'start'; return redraw(); }
    if (!m) return common(e);
    // Swap the two cards, then save everyone's position (0, 1, 2…) so the order is exact.
    const [i, step] = m.dataset.move.split(':').map(Number);
    const list = [...data.living];
    [list[i], list[i + step]] = [list[i + step], list[i]];
    busy(m, async () => {
      await Promise.all(list.map((b, pos) => sb.from('bun_bunnies').update({ position: pos }).eq('id', b.id).then(must)));
      redraw();
    });
  };
}

// A small line chart of every weigh-in, oldest on the left.
function weightChart(list) {
  if (list.length < 2) return '';
  const pts = [...list].reverse(), W = 600, H = 180, P = { l: 52, r: 12, t: 14, b: 26 };
  const days = d => new Date(d + 'T00:00').getTime() / 864e5;
  const x0 = days(pts[0].on_date), x1 = Math.max(days(pts.at(-1).on_date), x0 + 1);
  const vals = pts.map(p => inUnit(p.grams));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max((hi - lo) * .15, UNITS[unit].per === 1 ? 20 : .05);
  lo -= pad; hi += pad;
  const X = d => P.l + (days(d) - x0) / (x1 - x0) * (W - P.l - P.r), Y = v => P.t + (hi - v) / (hi - lo) * (H - P.t - P.b);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.on_date).toFixed(1)},${Y(vals[i]).toFixed(1)}`).join('');
  const ticks = [hi - pad, (hi + lo) / 2, lo + pad].map(v => `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/>
    <text x="${P.l - 8}" y="${Y(v) + 4}" text-anchor="end">${v.toFixed(UNITS[unit].dp)}</text>`).join('');
  return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight from ${fmtDate(pts[0].on_date)} to ${fmtDate(pts.at(-1).on_date)}: ${fmtWeight(pts[0].grams)} to ${fmtWeight(pts.at(-1).grams)}">
    ${ticks}<path d="${line}" class="line"/>${pts.map((p, i) => `<circle cx="${X(p.on_date).toFixed(1)}" cy="${Y(vals[i]).toFixed(1)}" r="3.5"><title>${fmtDate(p.on_date)}: ${fmtWeight(p.grams)}</title></circle>`).join('')}
    <text x="${P.l}" y="${H - 6}">${fmtDate(pts[0].on_date)}</text><text x="${W - P.r}" y="${H - 6}" text-anchor="end">${fmtDate(pts.at(-1).on_date)}</text></svg></figure>`;
}

async function bunnyPage(id) {
  reordering = false;
  const token = ++navToken;
  view(loading);
  const data = await loadAll();
  if (token !== navToken) return;
  const b = data.byId.get(id);
  if (!b) return view(`${crumbs([['Home', '#/'], ['Not Found']])}<div class="card empty"><p>That bunny isn't here. It may have been deleted.</p></div>`);
  const on = b.meds.filter(m => !m.stopped_on), off = b.meds.filter(m => m.stopped_on).sort(byDateDesc('stopped_on'));
  const edit = (kind, row) => `<button type="button" class="ghost small" data-edit="${kind}:${row.id}">Edit</button>`;
  const watching = b.notices.filter(n => !n.better_on), better = b.notices.filter(n => n.better_on);
  const noticeRow = n => `<li><div><b>${esc(n.what)}</b>${n.area ? ` <span class="area">${AREAS[n.area]}</span>` : ''}
      <div class="muted">${n.better_on ? `${fmtDate(n.on_date)} – better ${fmtDate(n.better_on)}` : `Since ${fmtDate(n.on_date)}`}</div>
      ${n.notes ? `<p class="notes">${esc(n.notes)}</p>` : ''}</div>
    <div class="row">${n.better_on ? '' : `<button type="button" class="ghost small" data-edit="better:${n.id}">Better</button>`}${edit('notice', n)}</div></li>`;
  const doseRows = m => m.doses.map((d, i) => `<li><span><b>${esc(doseText(d))}</b> <span class="muted">from ${fmtDate(d.from_date)}${i === 0 && !m.stopped_on ? ' · now' : ''}${d.note ? ` · ${esc(d.note)}` : ''}</span></span>${edit('dose', d)}</li>`).join('');
  const medCard = m => `<div class="med${m.stopped_on ? ' stopped' : ''}">
      <div class="row between"><h3>${esc(m.name)}</h3><div class="row">${m.stopped_on ? '' : `<button type="button" class="ghost small" data-edit="newdose:${m.id}">Change Dose</button>`}${edit('med', m)}</div></div>
      ${m.reason ? `<p class="muted for">For ${esc(m.reason)}</p>` : ''}
      <p class="dose">${m.stopped_on ? `Stopped ${fmtDate(m.stopped_on)}. Last dose: ${esc(doseText(m.dose))}` : `<b>${esc(doseText(m.dose))}</b> <span class="muted">since ${fmtDate(m.dose?.from_date || m.started_on)}</span>`}</p>
      ${m.notes ? `<p class="notes">${esc(m.notes)}</p>` : ''}
      <details class="fold"><summary>Dose History (${m.doses.length}) · started ${fmtDate(m.started_on)}</summary><ul class="rows">${doseRows(m)}</ul></details>
    </div>`;
  view(`${crumbs([['Home', '#/'], [b.name]])}
    <div class="page-head bunny-head big-head">${BUN}<div><h1 class="big">${esc(b.name)}</h1>
      <span class="muted">${[b.born && `${age(b.born, b.gone_on || today())} old`, b.gone_on && `passed ${fmtDate(b.gone_on)}`].filter(Boolean).join(' · ')}</span></div>
      <button type="button" class="ghost small push-right" data-edit="bunny:${b.id}">Edit</button></div>
    ${b.notes ? `<p class="notes">${esc(b.notes)}</p>` : ''}
    ${b.gone_on ? '' : addButtons()}

    <section class="card notices"><div class="row between"><h2>Something Off</h2><a href="#/log?b=${b.id}&t=notice" class="small-link">In the Log</a></div>
      ${watching.length ? `<ul class="rows">${watching.map(noticeRow).join('')}</ul>` : `<p class="muted">Nothing being watched now.${b.gone_on ? '' : ' Use + Something Off when they seem off from their normal.'}</p>`}
      ${better.length ? `<details class="fold"><summary>Better (${better.length})</summary><ul class="rows">${better.map(noticeRow).join('')}</ul></details>` : ''}</section>

    <section class="card"><div class="row between"><h2>Medicines</h2><a href="#/log?b=${b.id}&t=med" class="small-link">In the Log</a></div>
      ${on.map(medCard).join('') || '<p class="muted">Not on any medicine now.</p>'}
      ${off.length ? `<details class="fold"><summary>Stopped (${off.length})</summary>${off.map(medCard).join('')}</details>` : ''}</section>

    <section class="card"><div class="row between wrap"><h2>Weight</h2>${unitPicker()}</div>
      ${b.weights.length ? `<p class="big-num">${fmtWeight(b.weights[0].grams)} <span class="muted">${fmtDate(b.weights[0].on_date)}${weightChange(b.weights, 0) ? ' · ' + weightChange(b.weights, 0) : ''}</span></p>` : '<p class="muted">Not weighed yet.</p>'}
      ${weightChart(b.weights)}
      ${b.weights.length ? `<details class="fold"><summary>Every Weigh-In (${b.weights.length})</summary><ul class="rows">${b.weights.map((w, i) =>
        `<li><span><b>${fmtWeight(w.grams)}</b> <span class="muted">${fmtDate(w.on_date)}${weightChange(b.weights, i) ? ' · ' + weightChange(b.weights, i) : ''}${w.note ? ' · ' + esc(w.note) : ''}</span></span>${edit('weight', w)}</li>`).join('')}</ul></details>` : ''}</section>

    <section class="card"><div class="row between"><h2>Vet Visits</h2><a href="#/log?b=${b.id}&t=visit" class="small-link">In the Log</a></div>
      ${b.visits.length ? `<ul class="rows visits">${b.visits.map(v => `<li><div><b>${fmtDate(v.on_date)}</b>${v.vet ? ` <span class="muted">${esc(v.vet)}</span>` : ''}
        ${v.reason ? `<div>${esc(v.reason)}</div>` : ''}${v.notes ? `<p class="notes">${esc(v.notes)}</p>` : ''}</div>${edit('visit', v)}</li>`).join('')}</ul>` : '<p class="muted">No vet visits yet.</p>'}</section>`);
  wireCommon(data, b.id);
}
