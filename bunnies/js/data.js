// ---------- Data: everything, loaded at once (two bunnies' worth is small), and the add/edit dialogs ----------

const byDateDesc = key => (a, b) => b[key].localeCompare(a[key]) || b.created_at.localeCompare(a.created_at);
const today = () => iso(new Date());

// All tables, joined up: each bunny gets .weights, .meds, .visits and .notices (newest first); each med gets .doses
// (newest first) and .dose (the current one).
async function loadAll() {
  const q = (table, cols = '*') => sb.from(table).select(cols).then(must);
  const [bunnies, weights, meds, doses, visits, notices] = await Promise.all(
    ['bun_bunnies', 'bun_weights', 'bun_meds', 'bun_doses', 'bun_visits', 'bun_notices'].map(t => q(t)));
  bunnies.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));   // the order set by Reorder on Home
  const byId = new Map(bunnies.map(b => [b.id, Object.assign(b, { weights: [], meds: [], visits: [], notices: [] })]));
  weights.sort(byDateDesc('on_date')).forEach(w => byId.get(w.bunny_id)?.weights.push(w));
  visits.sort(byDateDesc('on_date')).forEach(v => byId.get(v.bunny_id)?.visits.push(v));
  notices.sort(byDateDesc('on_date')).forEach(n => byId.get(n.bunny_id)?.notices.push(n));
  const medById = new Map(meds.map(m => [m.id, Object.assign(m, { doses: [] })]));
  doses.sort(byDateDesc('from_date')).forEach(d => medById.get(d.med_id)?.doses.push(d));
  meds.sort((a, b) => a.name.localeCompare(b.name)).forEach(m => { m.dose = m.doses[0] || null; byId.get(m.bunny_id)?.meds.push(m); });
  return { bunnies, byId, medById, living: bunnies.filter(b => !b.gone_on) };
}

// ---------- Weight units ----------
// Saved in grams; shown in lb, kg, or g (chosen on this device).
const UNITS = { lb: { per: 453.592, dp: 2, step: '0.01' }, kg: { per: 1000, dp: 2, step: '0.01' }, g: { per: 1, dp: 0, step: '1' } };
let unit = (() => { try { return UNITS[localStorage.getItem('bunnies.unit')] ? localStorage.getItem('bunnies.unit') : 'lb'; } catch { return 'lb'; } })();
function setUnit(u) { unit = u; try { localStorage.setItem('bunnies.unit', u); } catch {} }
const inUnit = g => +(g / UNITS[unit].per).toFixed(UNITS[unit].dp);
const fmtWeight = g => `${inUnit(g).toLocaleString(undefined, { minimumFractionDigits: UNITS[unit].dp, maximumFractionDigits: UNITS[unit].dp })} ${unit}`;
const toGrams = v => Math.round(parseFloat(v) * UNITS[unit].per);
// "+0.12 lb" since the weigh-in before, or ''.
function weightChange(list, i) {
  const prev = list[i + 1];
  if (!prev) return '';
  const d = inUnit(list[i].grams) - inUnit(prev.grams);
  if (Math.abs(d) < 1e-9) return 'no change';
  return `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(UNITS[unit].dp)} ${unit}`;
}
const unitPicker = () => `<div class="units" role="group" aria-label="Weight unit">${Object.keys(UNITS).map(u =>
  `<button type="button" class="chip${u === unit ? ' on' : ''}" data-unit="${u}" aria-pressed="${u === unit}">${u}</button>`).join('')}</div>`;

// ---------- Dates and ages ----------
function age(born, until = today()) {
  if (!born) return '';
  const [y1, m1, d1] = born.split('-').map(Number), [y2, m2, d2] = until.split('-').map(Number);
  let months = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
  if (months < 0) return '';
  const y = Math.floor(months / 12), m = months % 12;
  return y ? `${plural(y, 'year')}${m ? `, ${plural(m, 'month')}` : ''}` : plural(m, 'month');
}
const fmtMonth = d => new Date(d + 'T00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const doseText = d => d ? [d.amount, d.how_often].filter(Boolean).join(', ') : '';
const opt = (v, label, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(label)}</option>`;
const clean = s => String(s ?? '').trim().replace(/[ \t]+/g, ' ');
const HOW_OFTEN = ['Once a day', 'Twice a day', 'Three times a day', 'Every other day', 'Once a week', 'As needed'];

// ---------- Dialogs ----------
// Each returns true when it saved or deleted something (the caller redraws), else false.

async function bunnyDialog(data, b = null) {
  const f = await ask({ title: b ? `Edit ${b.name}` : 'Add Bunny', ok: 'Save', extra: b ? { value: 'delete', label: 'Delete' } : null,
    body: `<label>Name<input name="name" value="${esc(b?.name)}" maxlength="30" autocomplete="off" required data-need="Type their name."></label>
      <label>Born <span class="muted">optional, a guess is fine</span><input type="date" name="born" value="${b?.born || ''}" max="${today()}"></label>
      <label>Notes <span class="muted">optional: breed, allergies, quirks</span><textarea name="notes" rows="3" maxlength="2000">${esc(b?.notes)}</textarea></label>
      ${b ? `<label>Passed On <span class="muted">only if they've died; they stay here with their history</span><input type="date" name="gone_on" value="${b.gone_on || ''}" max="${today()}"></label>` : ''}` });
  if (!f) return false;
  if (f.get('button') === 'delete') {
    if (!await confirmDelete(`Delete ${b.name}?`, `${esc(b.name)} and every weight, medicine, and vet visit saved for them are deleted for good. To keep their history, set Passed On instead.`)) return false;
    await sb.from('bun_bunnies').delete().eq('id', b.id).then(must);
    flash(`${b.name} deleted.`);
    goTo('#/');
    return false;   // goTo draws Home
  }
  const name = clean(f.get('name'));
  if (data.bunnies.some(x => x.id !== b?.id && x.name.toLowerCase() === name.toLowerCase())) { flash(`${name} is here already.`, 'error'); return false; }
  const row = { name, born: f.get('born') || null, notes: f.get('notes').trim() };
  if (b) row.gone_on = f.get('gone_on') || null;
  if (b) await sb.from('bun_bunnies').update(row).eq('id', b.id).then(must);
  else await sb.from('bun_bunnies').insert(row).then(must);
  flash(b ? 'Saved.' : `${name} added.`);
  return true;
}

// New: a field per bunny (weigh them together). Edit: one weigh-in.
async function weightDialog(data, { bunnyId = null, row = null } = {}) {
  const u = UNITS[unit];
  const num = (name, value, label, req) => `<label>${label}<span class="with-unit"><input type="number" name="${name}" inputmode="decimal" step="${u.step}" min="${inUnit(100)}" max="${inUnit(15000)}"
    value="${value ?? ''}" ${req ? 'required data-need="Enter the weight."' : ''} data-range="That doesn't look like a bunny's weight."><span class="unit">${unit}</span></span></label>`;
  const who = row ? [data.byId.get(row.bunny_id)] : bunnyId ? [data.byId.get(bunnyId)] : data.living;
  const f = await ask({ title: row ? `Edit ${who[0].name}'s Weight` : 'Add Weight', ok: 'Save', extra: row ? { value: 'delete', label: 'Delete' } : null,
    body: `<label>Date<input type="date" name="on_date" value="${row?.on_date || today()}" max="${today()}" required data-need="Pick the day."></label>
      ${who.map(b => num('w_' + b.id, row ? inUnit(row.grams) : '', who.length > 1 ? esc(b.name) : 'Weight', who.length === 1)).join('')}
      ${who.length > 1 ? '<p class="hint">Leave a bunny blank to skip them.</p>' : ''}
      <label>Note <span class="muted">optional</span><input name="note" value="${esc(row?.note)}" maxlength="500" autocomplete="off"></label>
      <p class="hint">In ${unit}. Change the unit on a bunny's page.</p>` });
  if (!f) return false;
  if (f.get('button') === 'delete') {
    if (!await confirmDelete('Delete This Weight?', `${fmtWeight(row.grams)} on ${fmtDate(row.on_date)} is deleted for good.`)) return false;
    await sb.from('bun_weights').delete().eq('id', row.id).then(must);
    flash('Weight deleted.');
    return true;
  }
  const rows = who.filter(b => f.get('w_' + b.id)).map(b => ({ bunny_id: b.id, on_date: f.get('on_date'), grams: toGrams(f.get('w_' + b.id)), note: f.get('note').trim() }));
  if (!rows.length) { flash('Enter at least one weight.', 'error'); return false; }
  if (row) await sb.from('bun_weights').update(rows[0]).eq('id', row.id).then(must);
  else await sb.from('bun_weights').insert(rows).then(must);
  flash(row ? 'Saved.' : rows.length > 1 ? 'Weights added.' : 'Weight added.');
  return true;
}

// New: tick the bunnies who went (one row each). Edit: one bunny's visit.
async function visitDialog(data, { bunnyId = null, row = null } = {}) {
  const pick = row ? '' : `<fieldset class="ticks"><legend>Who Went</legend>${data.living.map(b =>
    `<label class="tick"><input type="checkbox" name="who" value="${b.id}" ${!bunnyId || b.id === bunnyId ? 'checked' : ''}> ${esc(b.name)}</label>`).join('')}</fieldset>`;
  const f = await ask({ title: row ? `Edit ${data.byId.get(row.bunny_id).name}'s Vet Visit` : 'Add Vet Visit', ok: 'Save', wide: true,
    extra: row ? { value: 'delete', label: 'Delete' } : null,
    body: `<label>Date<input type="date" name="on_date" value="${row?.on_date || today()}" required data-need="Pick the day."></label>
      ${pick}
      <label>Vet or Clinic <span class="muted">optional</span><input name="vet" value="${esc(row?.vet)}" maxlength="80" autocomplete="off"></label>
      <label>Why <span class="muted">optional</span><input name="reason" value="${esc(row?.reason)}" maxlength="200" autocomplete="off" placeholder="Checkup, teeth, not eating…"></label>
      <label>Notes <span class="muted">optional: what the vet found and said</span><textarea name="notes" rows="5" maxlength="4000">${esc(row?.notes)}</textarea></label>` });
  if (!f) return false;
  if (f.get('button') === 'delete') {
    if (!await confirmDelete('Delete This Visit?', `The vet visit on ${fmtDate(row.on_date)} is deleted for good.`)) return false;
    await sb.from('bun_visits').delete().eq('id', row.id).then(must);
    flash('Visit deleted.');
    return true;
  }
  const base = { on_date: f.get('on_date'), vet: clean(f.get('vet')), reason: clean(f.get('reason')), notes: f.get('notes').trim() };
  if (row) await sb.from('bun_visits').update(base).eq('id', row.id).then(must);
  else {
    const who = f.getAll('who');
    if (!who.length) { flash('Tick at least one bunny.', 'error'); return false; }
    await sb.from('bun_visits').insert(who.map(bunny_id => ({ ...base, bunny_id }))).then(must);
  }
  flash(row ? 'Saved.' : 'Visit added.');
  return true;
}

const doseFields = (d = {}, prefill = {}) => `
  <div class="two">
    <label>Dose<input name="amount" value="${esc(d.amount ?? prefill.amount)}" maxlength="60" autocomplete="off" required data-need="Enter the dose." placeholder="0.4 ml"></label>
    <label>How Often <span class="muted">optional</span><input name="how_often" value="${esc(d.how_often ?? prefill.how_often)}" maxlength="60" autocomplete="off"></label>
  </div>
  <div class="often" role="group" aria-label="Fill in How Often">${HOW_OFTEN.map(o => `<button type="button" class="chip" data-often="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;

// A How Often chip fills the field (it stays free text). The chip that matches the field is lit.
function litOften(form) {
  const v = form.elements.how_often?.value.trim().toLowerCase();
  form.querySelectorAll('[data-often]').forEach(c => { const on = c.dataset.often.toLowerCase() === v; c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); });
}
$('#dlg').addEventListener('click', e => {
  const chip = e.target.closest('[data-often]');
  if (!chip) return;
  const input = chip.form.elements.how_often;
  input.value = chip.dataset.often;
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
$('#dlg').addEventListener('input', e => { if (e.target.name === 'how_often') litOften(e.target.form); });

// Starts a medicine: the medicine and its first dose.
async function newMedDialog(data, bunnyId = null) {
  const f = await ask({ title: 'Add Medicine', ok: 'Save', wide: true, onOpen: litOften,
    body: `<label>Bunny<select name="bunny_id" required data-need="Pick a bunny.">${bunnyId ? '' : '<option value="">Choose…</option>'}
        ${data.living.map(b => opt(b.id, b.name, b.id === bunnyId)).join('')}</select></label>
      <label>Medicine<input name="name" maxlength="60" autocomplete="off" required data-need="Type the medicine's name."></label>
      <label>For <span class="muted">optional</span><input name="reason" maxlength="200" autocomplete="off" placeholder="Arthritis, gut, pain…"></label>
      <label>Started<input type="date" name="started_on" value="${today()}" required data-need="Pick the day they started."></label>
      ${doseFields()}
      <label>Notes <span class="muted">optional: how to give it, what to watch for</span><textarea name="notes" rows="3" maxlength="2000"></textarea></label>` });
  if (!f) return false;
  const [med] = await sb.from('bun_meds').insert({ bunny_id: f.get('bunny_id'), name: clean(f.get('name')), reason: clean(f.get('reason')),
    started_on: f.get('started_on'), notes: f.get('notes').trim() }).select('id').then(must);
  try {
    await sb.from('bun_doses').insert({ med_id: med.id, from_date: f.get('started_on'), amount: clean(f.get('amount')), how_often: clean(f.get('how_often')) }).then(must);
  } catch (e) { await sb.from('bun_meds').delete().eq('id', med.id); throw e; }   // no medicine without a dose
  flash(`${clean(f.get('name'))} added.`);
  return true;
}

async function editMedDialog(med) {
  const f = await ask({ title: `Edit ${med.name}`, ok: 'Save', wide: true, extra: { value: 'delete', label: 'Delete' },
    body: `<label>Medicine<input name="name" value="${esc(med.name)}" maxlength="60" autocomplete="off" required data-need="Type the medicine's name."></label>
      <label>For <span class="muted">optional</span><input name="reason" value="${esc(med.reason)}" maxlength="200" autocomplete="off"></label>
      <div class="two">
        <label>Started<input type="date" name="started_on" value="${med.started_on}" required data-need="Pick the day they started."></label>
        <label>Stopped <span class="muted">blank if still on it</span><input type="date" name="stopped_on" value="${med.stopped_on || ''}"></label>
      </div>
      <label>Notes <span class="muted">optional</span><textarea name="notes" rows="3" maxlength="2000">${esc(med.notes)}</textarea></label>`,
    onOpen: form => { form.elements.stopped_on.min = form.elements.started_on.value; form.elements.started_on.onchange = e => { form.elements.stopped_on.min = e.target.value; }; } });
  if (!f) return false;
  if (f.get('button') === 'delete') {
    if (!await confirmDelete(`Delete ${med.name}?`, `${esc(med.name)} and its whole dose history are deleted for good. To keep the history, set Stopped instead.`)) return false;
    await sb.from('bun_meds').delete().eq('id', med.id).then(must);
    flash(`${med.name} deleted.`);
    return true;
  }
  await sb.from('bun_meds').update({ name: clean(f.get('name')), reason: clean(f.get('reason')), started_on: f.get('started_on'),
    stopped_on: f.get('stopped_on') || null, notes: f.get('notes').trim() }).eq('id', med.id).then(must);
  flash('Saved.');
  return true;
}

// New: the vet changed the dose (starts filled with the current one). Edit: fix one dose in the history.
async function doseDialog(med, row = null) {
  const canDelete = row && med.doses.length > 1;
  const f = await ask({ title: row ? `Edit ${med.name} Dose` : `Change ${med.name} Dose`, ok: 'Save', wide: true, onOpen: litOften,
    extra: canDelete ? { value: 'delete', label: 'Delete' } : null,
    body: `${row ? '' : `<p class="muted">Now: ${esc(doseText(med.dose))}. The old dose stays in the history.</p>`}
      <label>From<input type="date" name="from_date" value="${row?.from_date || today()}" min="${med.started_on}" required data-need="Pick the day it starts."></label>
      ${doseFields(row || {}, row ? {} : med.dose || {})}
      <label>Note <span class="muted">optional: why it changed</span><input name="note" value="${esc(row?.note)}" maxlength="500" autocomplete="off"></label>` });
  if (!f) return false;
  if (f.get('button') === 'delete') {
    if (!await confirmDelete('Delete This Dose?', `${esc(doseText(row))} from ${fmtDate(row.from_date)} comes out of the history.`)) return false;
    await sb.from('bun_doses').delete().eq('id', row.id).then(must);
    flash('Dose deleted.');
    return true;
  }
  const dose = { from_date: f.get('from_date'), amount: clean(f.get('amount')), how_often: clean(f.get('how_often')), note: clean(f.get('note')) };
  if (row) await sb.from('bun_doses').update(dose).eq('id', row.id).then(must);
  else await sb.from('bun_doses').insert({ ...dose, med_id: med.id }).then(must);
  flash(row ? 'Saved.' : 'Dose changed.');
  return true;
}

// ---------- Something Off ----------
// A note when a bunny seems off from their normal. Open (watching) until better_on is set.
const AREAS = { moving: 'Moving', eating: 'Eating', poops: 'Poops', eyes: 'Eyes and Nose', teeth: 'Teeth', skin: 'Skin and Fur', behavior: 'Behavior', other: 'Other' };

async function noticeDialog(data, { bunnyId = null, row = null } = {}) {
  const area = row?.area || '';
  const f = await ask({ title: row ? `Edit ${data.byId.get(row.bunny_id).name}: Something Off` : 'Something Off', ok: 'Save', wide: true,
    extra: row ? { value: 'delete', label: 'Delete' } : null,
    body: `${row ? '' : `<label>Bunny<select name="bunny_id" required data-need="Pick a bunny.">${bunnyId ? '' : '<option value="">Choose…</option>'}
        ${data.living.map(b => opt(b.id, b.name, b.id === bunnyId)).join('')}</select></label>`}
      <label>What You Noticed<input name="what" value="${esc(row?.what)}" maxlength="120" autocomplete="off" required data-need="Say what seems off." placeholder="Walking a bit rougher"></label>
      <fieldset class="chips"><legend>Area <span class="muted">optional</span></legend>
        ${Object.entries(AREAS).map(([k, l]) => `<label class="chip-radio"><input type="radio" name="area" value="${k}" ${area === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</fieldset>
      <div class="two">
        <label>Noticed On<input type="date" name="on_date" value="${row?.on_date || today()}" max="${today()}" required data-need="Pick the day."></label>
        ${row ? `<label>Better On <span class="muted">blank if still watching</span><input type="date" name="better_on" value="${row.better_on || ''}" min="${row.on_date}" max="${today()}"></label>` : ''}
      </div>
      <label>Notes <span class="muted">optional: what it looks like, when it happens</span><textarea name="notes" rows="4" maxlength="4000">${esc(row?.notes)}</textarea></label>`,
    // Tapping the lit area again clears it (radios can't be unticked otherwise).
    onOpen: form => form.querySelectorAll('[name=area]').forEach(r => {
      r.onpointerdown = () => { r.dataset.was = r.checked; };
      r.onclick = () => { if (r.dataset.was === 'true') r.checked = false; r.dataset.was = r.checked; };
    }) });
  if (!f) return false;
  if (f.get('button') === 'delete') {
    if (!await confirmDelete('Delete This Note?', `"${esc(row.what)}" from ${fmtDate(row.on_date)} is deleted for good. To keep it, set Better On instead.`)) return false;
    await sb.from('bun_notices').delete().eq('id', row.id).then(must);
    flash('Deleted.');
    return true;
  }
  const rec = { on_date: f.get('on_date'), what: clean(f.get('what')), area: f.get('area') || '', notes: f.get('notes').trim() };
  if (row) {
    rec.better_on = f.get('better_on') || null;
    if (rec.better_on && rec.better_on < rec.on_date) { flash("Better On can't be before the day you noticed it.", 'error'); return false; }
    await sb.from('bun_notices').update(rec).eq('id', row.id).then(must);
  } else await sb.from('bun_notices').insert({ ...rec, bunny_id: f.get('bunny_id') }).then(must);
  flash(row ? 'Saved.' : 'Noted. It stays on Home until you mark it Better.');
  return true;
}

async function betterDialog(data, n) {
  const f = await ask({ title: 'Mark Better', ok: 'Mark Better',
    body: `<p>${esc(data.byId.get(n.bunny_id).name)}: ${esc(n.what)}, noticed ${fmtDate(n.on_date)}.</p>
      <label>Better Since<input type="date" name="better_on" value="${today()}" min="${n.on_date}" max="${today()}" required data-need="Pick the day."></label>` });
  if (!f) return false;
  await sb.from('bun_notices').update({ better_on: f.get('better_on') }).eq('id', n.id).then(must);
  flash('Marked better.');
  return true;
}
