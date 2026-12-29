/* =========================================================================
   location — the windows: where I sleep (the evening question, and the same by
   hand), a transfer, a reminder. Each is a k.ui.sheet, so Escape, × and the way
   back of the focus are the app's. One is open at a time, except a reminder,
   which may lie over the window of a calendar event.
   ========================================================================= */

import { el, fill, ui, toast } from '/js/sdk/kit.js';
import { dateKey, homeName, lastTook, reminderTitle, span, timeKey, transferFacts } from '../shared/words.js';

const DAY = 864e5, MIN = 60000;

/** A line with a square to tick: { el, get(), set(on, meta), disable(on) }. */
export function tick({ title, meta, on = false, onChange }) {
  const box = ui.check({ on, label: title, onChange: (v) => { on = v; if (onChange) onChange(v); } });
  const row = ui.setting({ title, meta, control: box });
  row.classList.add('loctick');
  row.querySelector('.srow__text').addEventListener('click', () => { if (!box.disabled) box.click(); });
  return { el: row, get: () => on, set: (v, m) => { on = v; box.update({ on: v }); if (m !== undefined) row.update({ meta: m }); }, disable: (v) => box.update({ disabled: v }) };
}

export const placeOptions = (places) => places.map((p) => ({ value: p.place_id, label: p.name }));

/**
 * A window gives the focus back to what opened it, but a save redraws the lists
 * under it and that line is a new one. Called when it opens, the answer when it
 * has closed: the same line again, or the last one of its list.
 */
function comeBack() {
  const from = document.activeElement, list = from && from.closest('.loclists, .locevent');
  const key = list && (from.closest('[data-key]') || { dataset: {} }).dataset.key;
  return () => {
    if (!list || !list.isConnected || from.isConnected) return;
    const line = [...list.querySelectorAll('[data-key]')].find((n) => n.dataset.key === key) || list.querySelector('.locadd');
    const to = line && (line.matches('button') ? line : line.querySelector('button'));
    if (to) to.focus({ preventScroll: true });
  };
}

export function createWindows(k, data) {
  let open = null;
  const close = () => { const w = open; open = null; if (w) w.close(); };
  function show(opts) {
    close();
    const back = comeBack();
    const w = open = ui.sheet({ ...opts, onClose: () => { if (open === w) open = null; back(); if (opts.onClose) opts.onClose(); } });
    return w;
  }
  const errorLine = () => el('p.field__err', { role: 'alert', hidden: true });
  const fail = (line, e) => { line.textContent = e ? e.message || String(e) : ''; line.hidden = !e; if (e) line.scrollIntoView({ block: 'nearest' }); };
  /** One press, one request: the main button of a window waits for the answer. */
  const once = (line, fn) => {
    let busy = false;
    return async () => {
      if (busy) return;
      busy = true; fail(line, null);
      try { await fn(); } catch (e) { fail(line, e); } finally { busy = false; }
    };
  };

  /* ---- where I sleep --------------------------------------------------------- */

  let asked = null;      // the proposal the open window answers

  /** `ask`: the evening question of data.state.proposal; without it the same choice by hand. */
  function openWorld({ ask = false } = {}) {
    const st = data.state || {}, pr = ask ? st.proposal : null;
    const home = st.world && data.place(st.world.place_id), near = pr && pr.nearest && data.place(pr.nearest.place_id);
    const name = `locw-${Date.now()}`;
    const list = pr ? [
      near && { v: near.place_id, title: near.name, meta: homeName(near) !== near.name ? homeName(near) : '' },
      home && { v: home.place_id, title: `Zůstává ${home.name}`, meta: homeName(home) !== home.name ? homeName(home) : '' },
    ].filter(Boolean) : data.places.filter((p) => p.is_world).map((p) => ({ v: p.place_id, title: p.name, meta: home === p ? 'teď bydlím tady' : homeName(p) !== p.name ? homeName(p) : '' }));
    list.push({ v: 'temp', title: 'Někde dočasně', meta: 'třeba hory' }, { v: 'none', title: 'Neznámá lokace', meta: 'bez popisku' });

    let value = near ? near.place_id : pr ? null : home ? home.place_id : null;
    const err = errorLine();
    const what = ui.field({ label: 'Název', placeholder: 'Hory', maxlength: 60, onInput: () => fail(err, null), onEnter: () => save() });
    const till = ui.field({ label: 'Do kdy (nepovinné)', kind: 'date', min: dateKey(Date.now()) });
    const temp = el('div.fieldrow', [what, till]);
    const paint = () => { temp.hidden = value !== 'temp'; };
    const rows = list.map((o) => [
      el('label.locpick', [
        el('input', { type: 'radio', name, value: o.v, checked: o.v === value, onchange: () => { value = o.v; paint(); if (value === 'temp') what.control.focus(); } }),
        el('span.locpick__name', o.title), el('span.muted-3', o.meta),
      ]),
      o.v === 'temp' ? temp : null,
    ]);
    const save = once(err, async () => {
      if (!value) throw new Error('Vyber jednu možnost.');
      if (value === 'temp' && !what.control.value.trim()) { what.control.focus(); throw new Error('Napiš, jak se to místo jmenuje.'); }
      const body = value === 'temp' ? { temporary: { name: what.control.value.trim(), until: till.control.value ? endOf(till.control.value) : null } } : { place_id: value === 'none' ? null : value };
      await data.write('world', 'POST', body);
      close();
      const now = data.state && data.state.world;
      toast(now ? `Bydlíš teď: ${homeName(data.place(now.place_id)) || now.name}.` : 'Uloženo: neznámá lokace.');
    });
    paint();
    asked = pr ? pr.at : null;
    show({
      title: pr ? 'Kde dnes spíš?' : 'Kde bydlíš?',
      mount: (body) => fill(body, [
        el('p.loctext', pr ? (near ? `Nejblíž máš: ${homeName(near)}. Mám změnit, kde bydlíš?` : 'Jsi daleko od místa, kde bydlíš. Mám to změnit?') : 'Vyber místo, kde teď přespáváš a máš věci.'),
        el('div', { role: 'radiogroup', 'aria-label': pr ? 'Kde dnes spíš' : 'Kde bydlíš' }, rows),
        pr ? el('p.muted-3.locfoot', 'Když neodpovíš do 4:00, uloží se neznámá lokace.') : null, err,
      ]),
      actions: [{ label: 'Potvrdit', kind: 'accent', run: save }],
      onClose: () => { asked = null; },
    });
  }
  const endOf = (date) => new Date(`${date}T23:59`).toISOString();
  /** Answered on another device: the question goes away here too. */
  data.on(() => { if (asked && !(data.state && data.state.proposal && data.state.proposal.at === asked)) close(); });

  /* ---- a reminder ------------------------------------------------------------- */

  /** A new one ({ place_id, moment }), or `reminder` to change or delete. The server has no change: the new one is stored first. */
  function openReminder({ reminder = null, place_id = null, moment = 'leave', fixed = false } = {}) {
    const r = reminder || { place_id: place_id || (data.state && data.state.place && data.state.place.place_id) || (data.places[0] || {}).place_id, moment, text: '', task: null, repeats: false };
    const err = errorLine();
    const place = ui.field({ label: 'Lokace', control: ui.select({ value: r.place_id, options: placeOptions(data.places), disabled: fixed }) });
    let when = r.moment;
    const seg = ui.field({ label: 'Kdy', control: ui.seg({ value: when, options: [{ value: 'leave', label: 'Až odejdu' }, { value: 'arrive', label: 'Až dorazím' }], onChange: (v) => { when = v; } }) });
    const svc = k.use('tasks.v1');
    const open_ = ((svc && svc.tasks && svc.tasks()) || []).filter((t) => !t.done || (r.task && r.task.id === t.id));
    if (r.task && !open_.some((t) => t.id === r.task.id)) open_.unshift({ id: r.task.id, label: r.task.label });
    const task = open_.length ? ui.field({ label: 'Úkol', control: ui.select({ value: r.task ? r.task.id : '', options: [{ value: '', label: 'Bez úkolu' }, ...open_.map((t) => ({ value: t.id, label: t.label }))] }) }) : null;
    const text = ui.field({ label: task ? 'Text (k úkolu nepovinný)' : 'Text', placeholder: 'Třeba Cestou nakoupit', maxlength: 200, value: r.text, onEnter: () => save() });
    const each = tick({ title: 'Pokaždé', meta: 'jinak jen jednou', on: r.repeats });
    let sheet;
    const save = once(err, async () => {
      const tid = task ? task.control.value : '', words = text.control.value.trim();
      if (!tid && !words) { text.control.focus(); throw new Error(task ? 'Vyber úkol, nebo napiš text.' : 'Napiš, co ti mám připomenout.'); }
      await data.call('reminders', 'POST', { place_id: place.control.value, moment: when, text: words, task_id: tid || null, repeats: each.get() });
      if (reminder) await data.call(`reminders/${reminder.reminder_id}`, 'DELETE');
      await data.load();
      sheet.close();
      toast('Připomenutí uloženo.');
    });
    const drop = once(err, async () => {
      await data.write(`reminders/${reminder.reminder_id}`, 'DELETE');
      sheet.close();
      const again = { place_id: reminder.place_id, moment: reminder.moment, text: reminder.text, task_id: reminder.task_id, repeats: reminder.repeats };
      toast(`Připomenutí „${reminderTitle(reminder)}“ smazáno.`, { action: { label: 'Vrátit', run: () => data.write('reminders', 'POST', again).catch((e) => toast(e.message)) } });
    });
    const back = comeBack();
    sheet = ui.sheet({
      onClose: back,
      title: reminder ? 'Připomenutí' : 'Nové připomenutí',
      mount: (body) => fill(body, [el('div.locform', [place, seg, task, text, each.el]), err]),
      actions: [{ label: 'Uložit připomenutí', kind: 'accent', run: save }, reminder ? { label: 'Smazat', kind: 'dangerghost', run: drop } : { label: 'Zrušit' }],
    });
  }

  /* ---- a transfer ------------------------------------------------------------- */

  /** What „Při odchodu připomenout“ made: the one-time reminder with the plan's own note. */
  const noteReminder = (t) => (t.note && t.from_id ? data.reminders.find((r) => r.place_id === t.from_id && r.moment === 'leave' && r.text === t.note && !r.repeats && !r.task_id && r.active) : null);

  async function openTransfer({ id = null, date = null, start = null, from_id = null, to_id = null } = {}) {
    if (!data.loaded) await data.load();
    let t = null;
    if (id) {
      try { t = (await data.call(`transfers/${encodeURIComponent(id)}`)).transfer; } catch (e) { toast(e.message === 'přesun neexistuje' ? 'Tenhle přesun už není.' : e.message); return; }
      if (t.state !== 'planned') { showFacts(t); return; }
    }
    if (!data.places.length) { toast('Kacey zatím nezná žádnou lokaci.', { action: { label: 'Přidat', run: () => k.nav.go('location') } }); return; }
    planWindow(t, { date, start, from_id, to_id });
  }

  function showFacts(t) {
    const f = transferFacts(t), err = errorLine();
    const drop = once(err, async () => {
      if (!await ui.confirm('Přesun zmizí z kalendáře a Kacey podle něj už nebude odhadovat, jak dlouho cesta trvá. Vrátit to nejde.', { title: 'Smazat přesun', ok: 'Smazat', danger: true })) return;
      await data.write(`transfers/${t.transfer_id}`, 'DELETE');
      close();
      toast('Přesun smazán.');
    });
    show({
      title: 'Přesun',
      mount: (body) => fill(body, [
        el('h3.sideh', f.title), el('p.muted-3', f.state),
        el('div.lines.locfacts', f.rows.map((r) => ui.row({ title: r.label, meta: r.meta || null, trailing: r.value }))), err,
      ]),
      actions: [{ label: 'Hotovo', kind: 'accent' }, t.state !== 'under_way' && { label: 'Smazat', kind: 'dangerghost', run: drop }].filter(Boolean),
    });
  }

  function planWindow(t, o) {
    const st = data.state || {}, now = Date.now(), quarter = Math.ceil(now / (15 * MIN)) * 15 * MIN;
    const hm = o.start && (/^\d{1,2}:\d\d$/.test(o.start) ? o.start.padStart(5, '0') : timeKey(Date.parse(o.start)));
    const begin = t ? Date.parse(t.planned_start) : +new Date(`${o.date || dateKey(quarter)}T${hm || timeKey(quarter)}`);
    const here = (st.enabled && st.place && st.place.place_id) || (st.world && st.world.place_id) || '';
    let past = [], ownEnd = !!t, on = true;

    const opts = placeOptions(data.places), err = errorLine();
    const from = ui.field({ label: 'Odkud', control: ui.select({ value: t ? t.from_id || '' : o.from_id || (o.to_id === here ? '' : here), options: [{ value: '', label: 'Odkudkoli' }, ...opts], onChange: () => paint() }) });
    const to = ui.field({ label: 'Kam', control: ui.select({ value: t ? t.to_id : o.to_id || '', options: [...(t ? [] : [{ value: '', label: 'Vyber' }]), ...opts], onChange: () => paint() }) });
    const day = ui.field({ label: 'Den', kind: 'date', value: dateKey(begin) });
    const leave = ui.field({ label: 'Vyrazím', kind: 'time', value: timeKey(begin), onInput: () => paint() });
    const arrive = ui.field({ label: 'Dorazím', kind: 'time', value: timeKey(t ? Date.parse(t.planned_end) : begin + 30 * MIN), onInput: () => { ownEnd = true; paint(); } });
    const hint = el('p.muted-3', { 'aria-live': 'polite' });
    const sleep = tick({ title: 'Budu tam i přespávat', meta: 'změní světovou lokaci', on: !!(t && t.level === 'world') });
    const note = ui.field({ label: 'Při odchodu připomenout', placeholder: 'Třeba Cestou nakoupit', maxlength: 200, value: t ? t.note : '' });

    const minutes = (v) => { const [h, m] = String(v || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };
    function paint() {
      const target = data.place(to.control.value), took = lastTook(past, from.control.value || null, to.control.value);
      if (took && !ownEnd && minutes(leave.control.value) != null) arrive.control.value = timeKey(+new Date(`2000-01-01T${leave.control.value}`) + Math.round(took / MIN) * MIN);
      const over = minutes(arrive.control.value) != null && minutes(arrive.control.value) <= minutes(leave.control.value);
      hint.textContent = [took && `Naposledy ti to trvalo ${span(took)}.`, over && 'Příchod je až druhý den.'].filter(Boolean).join(' ');
      hint.hidden = !hint.textContent;
      const can = !!(target && target.is_world);
      sleep.disable(!can);
      sleep.set(can && sleep.get(), can || !target ? 'změní světovou lokaci' : 'jde jen u míst, kde přespáváš');
      note.update({ hint: from.control.value ? null : 'Připomenu to, když vybereš, odkud vyrážíš.' });
    }
    const save = once(err, async () => {
      if (!to.control.value) { to.control.focus(); throw new Error('Vyber, kam jedeš.'); }
      if (from.control.value === to.control.value) throw new Error('Odkud a kam je stejné místo.');
      if (!day.control.value || minutes(leave.control.value) == null || minutes(arrive.control.value) == null) throw new Error('Doplň den a oba časy.');
      const a = +new Date(`${day.control.value}T${leave.control.value}`), b = new Date(`${day.control.value}T${arrive.control.value}`);
      if (+b <= a) b.setDate(b.getDate() + 1);
      const words = note.control.value.trim(), old = t && noteReminder(t);
      const body = { level: sleep.get() ? 'world' : 'day', from_id: from.control.value || null, to_id: to.control.value, planned_start: new Date(a).toISOString(), planned_end: b.toISOString(), note: words };
      await data.call(t ? `transfers/${t.transfer_id}` : 'transfers', t ? 'PATCH' : 'POST', body);
      if (!(old && old.text === words && old.place_id === body.from_id)) {
        if (old) await data.call(`reminders/${old.reminder_id}`, 'DELETE');
        if (words && body.from_id) await data.call('reminders', 'POST', { place_id: body.from_id, moment: 'leave', text: words });
      }
      await data.load();
      close();
      toast(t ? 'Přesun upraven.' : 'Přesun uložen.');
    });
    const drop = once(err, async () => {
      const old = noteReminder(t);
      await data.call(`transfers/${t.transfer_id}`, 'DELETE');
      if (old) await data.call(`reminders/${old.reminder_id}`, 'DELETE');
      await data.load();
      close();
      toast('Přesun zrušen.', { action: { label: 'Vrátit', run: async () => {
        try {
          await data.call('transfers', 'POST', { level: t.level, from_id: t.from_id, to_id: t.to_id, planned_start: t.planned_start, planned_end: t.planned_end, note: t.note });
          if (old) await data.call('reminders', 'POST', { place_id: old.place_id, moment: 'leave', text: old.text });
        } catch (e) { toast(e.message); }
        data.load();
      } } });
    });
    show({
      title: t ? 'Naplánovaný přesun' : 'Nový přesun',
      mount: (body) => { fill(body, [el('div.locform', [el('div.fieldrow', [from, to]), day, el('div.fieldrow', [leave, arrive]), hint, sleep.el, note]), err]); paint(); },
      actions: [{ label: 'Uložit přesun', kind: 'accent', run: save }, t ? { label: 'Zrušit přesun', kind: 'dangerghost', run: drop } : { label: 'Zrušit' }],
      onClose: () => { on = false; },
    });
    // How long it took before comes a moment later; the window does not wait for it.
    data.call(`transfers?from=${new Date(now - 365 * DAY).toISOString()}&to=${new Date(now + DAY).toISOString()}`).then((r) => { past = r.transfers; if (on) paint(); }, () => {});
  }

  k.onDispose(close);
  return { openWorld, openReminder, openTransfer, close, isAsking: () => !!asked };
}
