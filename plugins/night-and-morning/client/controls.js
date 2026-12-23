/* =========================================================================
   NOC A RÁNO, STAV NOCI, RANNÍ CHECKLIST — the night's controls.
   (Kacey 1 views/controller.js groups "Noc a ráno", "Stav noci" and "Ranní
   checklist", docs/DREAM.md §14; Claude Design 5b.)

   Three mounts, each used twice: as blocks (the Controller's block slots
   night-and-morning.settings / .status / .checklist, and any layout page) and
   as the plugin's settings groups on the Pluginy page. Every mount draws its
   own copy and redraws on night changes and store changes.

   The settings are the plugin's (GET/PUT /api/night/settings: night, Kacey 1
   settings.night). The checklist for the coming mornings is the app section
   `morning` (store.patch, PUT /api/app/morning — the plugin owns it).
   ========================================================================= */

import { el, fill, ui, store, say, go, checklist as cl } from '/js/sdk/kit.js';
import { night, onNight, runNightNow, saveSettings } from './nightapi.js';
import { renderRows, addRow } from './checkedit.js';
import { alive } from './host.js';

var newKey = cl.newKey, itemsWord = cl.itemsWord, MAX_ITEMS = cl.MAX_ITEMS;

/* settings.night, key by key. The server merges the same defaults under what
   is stored (server/night.js NIGHT_DEFAULTS); these are kept in step by hand. */
var NIGHT_DEFAULTS = {
  enabled: true, sleep_delay_min: 60, fallback_on: true, fallback: '04:00',
  morning_end: '09:00', screen_idle_min: 3, lid_check: true
};

function nightSettings() { return Object.assign({}, NIGHT_DEFAULTS, (night.settings && night.settings.night) || {}); }

var mounts = { settings: [], status: [], checklist: [] };

function setNight(key, value) {
  var patch = {};
  patch[key] = value;
  // Drawn at once with the new value; the answer (or the event) settles it.
  night.settings.night = Object.assign(nightSettings(), patch);
  renderAll('settings');
  saveSettings({ night: patch }).catch(function (e) { say('Nastavení se nepodařilo uložit: ' + e.message); });
}

function hhmmPlus(hhmm, delta) {
  var p = String(hhmm).split(':').map(Number);
  var m = Math.max(6 * 60, Math.min(12 * 60, p[0] * 60 + p[1] + delta));
  return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2);
}

var NIGHT_ROWS = [
  { key: 'enabled', type: 'switch', name: 'Noční běh', meta: 'po usnutí, kalendář a rutina' },
  { key: 'sleep_delay_min', type: 'step', name: 'Zpoždění po usnutí', meta: 'klid bez dotyku a hlasu',
    show: function (v) { return v + ' min'; }, step: function (v, d) { return Math.max(15, Math.min(180, v + d * 15)); } },
  { key: 'fallback_on', type: 'switch', name: 'Záložní běh', meta: 'když spánek nepřijde nebo běh selže' },
  { key: 'morning_end', type: 'step', name: 'Konec rána', meta: 'ranní obrazovka zhasne',
    show: function (v) { return v; }, step: function (v, d) { return hhmmPlus(v, d * 30); } },
  { key: 'screen_idle_min', type: 'step', name: 'Uspání obrazovky', meta: 'mimo ráno, bez dotyku',
    show: function (v) { return v + ' min'; }, step: function (v, d) { return Math.max(1, Math.min(15, v + d)); } },
  { key: 'lid_check', type: 'switch', name: 'Kontrola víka', meta: 'zavřené víko brief nepřehraje' }
];

function nightRow(row) {
  var s = nightSettings();
  var v = s[row.key];
  var meta = row.key === 'fallback_on' ? 've ' + String(s.fallback).replace(/^0/, '') + ', ' + row.meta : row.meta;
  if (row.type === 'switch') {
    return ui.setting({
      title: row.name, meta: meta,
      control: ui.switch({ on: !!v, label: 'Přepnout ' + row.name, onChange: function (on) { setNight(row.key, on); } })
    });
  }
  return ui.setting({
    title: row.name, meta: meta,
    control: ui.stepper({ text: row.show(v), onStep: function (d) { setNight(row.key, row.step(v, d)); } })
  });
}

/** "dnes", "včera" or "6. 10." */
function dayWord(isoOrDate) {
  var d = new Date(String(isoOrDate).length === 10 ? isoOrDate + 'T12:00' : isoOrDate);
  var a = new Date(d); a.setHours(0, 0, 0, 0);
  var t = new Date(); t.setHours(0, 0, 0, 0);
  var ago = Math.round((t - a) / 864e5);
  return ago === 0 ? 'dnes' : ago === 1 ? 'včera' : d.getDate() + '. ' + (d.getMonth() + 1) + '.';
}

function hm(iso) {
  if (!iso) return '—';
  var d = new Date(iso);
  return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
}

function stateRows() {
  var n = night.state;
  if (!n) return [['Stav', 'server noc nehlásí', 'warn']];
  var sc = n.screen || {}, sl = n.sleep || {}, run = n.run || {}, last = run.last, ls = n.lightsd || {};
  var sleepText = sl.state === 'asleep' ? 'potvrzen ' + hm(sl.since)
    : sl.state === 'winding_down' ? 'usíná do ' + hm(sl.until)
    : 'vzhůru' + (sl.reason === 'sunrise' ? ', svítá' : '');
  // "dnes 00:11 · ok · 41 s"
  var secs = last && last.started_at && last.finished_at ? Math.round((new Date(last.finished_at) - new Date(last.started_at)) / 1000) : null;
  var lastText = last
    ? dayWord(last.started_at || last.logical_date) + ' ' + hm(last.started_at) + ', ' +
      (last.status === 'done' ? 'v pořádku' : last.status === 'failed' ? 'selhal' : 'běží') + (secs != null && last.status !== 'running' ? ', ' + secs + ' s' : '')
    : 'zatím žádný';
  // "zhasnutá, vzbudí ji svítání" when the screen is off and the sunrise will wake it.
  var scWord = sc.state === 'off' && ls.wake_at ? 'zhasnutá, vzbudí ji svítání'
    : ({ on: 'svítí', dim: 'ztlumená', off: 'zhasnutá' }[sc.state] || (sc.state && sc.state !== 'unknown' ? sc.state : 'neznámá'));
  return [
    ['Obrazovka', scWord + (sc.backend === 'none' ? ', neřídím ji' : ''), sc.backend === 'none' ? 'warn' : null],
    ['Víko', { open: 'otevřené', closed: 'zavřené', unknown: 'neznámé' }[sc.lid] || '—', sc.lid === 'closed' ? 'warn' : sc.lid === 'open' ? 'ok' : null],
    ['Spánek', sleepText],
    ['Poslední běh', lastText, last ? (last.status === 'done' ? 'ok' : last.status === 'failed' ? 'bad' : null) : null],
    ['Příští běh', run.running ? 'běží pro ' + run.running : 'po usnutí' + (nightSettings().fallback_on ? ', záloha ' + ((run.next && run.next.fallback) || '04:00') : '')],
    ['Svítání', ls.wake_at ? ls.wake_at : ls.mode === 'down' ? 'světla neodpovídají' : 'nenastavené', ls.mode === 'down' ? 'warn' : null]
  ];
}

/** Run the night now; a night that already ran asks before it runs again. */
export function runNow(force) {
  runNightNow(force).then(function () {
    say('Noční běh spuštěn. Výsledek uvidíš ve Stavu noci a v Ranním briefu.');
  }).catch(function (e) {
    if (!force) say('Pro tento den už běh proběhl nebo běží.', { label: 'Spustit znovu', run: function () { runNow(true); } });
    else say('Běh nejde spustit: ' + e.message);
  });
}

/* ---- the morning checklist ---------------------------------------------------
   The default list, for the coming mornings: today's record is not touched
   (the morning screen's own editor does that). One-offs Kacey added for the
   next morning show with "jen zítra" and can be renamed or removed here. */

function checklist() { return store.data.morning || { items: [], once: [] }; }

function patchChecklist(fn) {
  store.patch('morning', function (m) {
    var cur = m || { items: [], once: [] };
    return fn({ items: cur.items.slice(), once: cur.once.slice() });
  });
}

function renderChecklistInto(m) {
  var c = checklist();
  var rows = c.items.map(function (i) { return { key: i.key, label: i.label }; })
    .concat(c.once.map(function (o) { return { key: o.key, label: o.label, once: true, note: o.note }; }));
  m.count.textContent = itemsWord(c.items.length) + (c.once.length ? ', ' + c.once.length + ' jen zítra' : '');
  if (!m.rows) return;          // Nastavení's row shows the count only
  renderRows(m.rows, rows, {
    onRename: function (key, label) {
      patchChecklist(function (x) {
        x.items = x.items.map(function (i) { return i.key === key ? { key: i.key, label: label } : i; });
        x.once = x.once.map(function (o) { return o.key === key ? Object.assign({}, o, { label: label }) : o; });
        return x;
      });
    },
    onRemove: function (key) {
      var before = checklist();
      var gone = rows.filter(function (r) { return r.key === key; })[0];
      patchChecklist(function (x) {
        x.items = x.items.filter(function (i) { return i.key !== key; });
        x.once = x.once.filter(function (o) { return o.key !== key; });
        return x;
      });
      say((gone ? gone.label : 'Položka') + ' odebráno z ranního checklistu', {
        label: 'Vrátit', run: function () { store.patch('morning', before); }
      });
    },
    onMove: function (key, to) {
      patchChecklist(function (x) {
        var from = x.items.findIndex(function (i) { return i.key === key; });
        if (from < 0) return x;
        var item = x.items.splice(from, 1)[0];
        x.items.splice(to, 0, item);
        return x;
      });
    }
  });
}

/* ---- the mounts ------------------------------------------------------------------- */

function renderOne(kind, m) {
  if (kind === 'settings') fill(m.rows, NIGHT_ROWS.map(nightRow));
  else if (kind === 'status') m.rows.update({ rows: stateRows() });
  else if (kind === 'checklist') renderChecklistInto(m);
}

function renderAll(kind) {
  if (!alive()) return;
  (kind ? [kind] : ['settings', 'status', 'checklist']).forEach(function (k) {
    mounts[k].forEach(function (m) { renderOne(k, m); });
  });
}

function checklistEditor(m) {
  m.rows = el('div.checkedit');
  var add = addRow({
    onAdd: function (label) {
      if (checklist().items.length >= MAX_ITEMS) { say('Checklist má už ' + MAX_ITEMS + ' položek.'); return; }
      patchChecklist(function (x) { x.items.push({ key: newKey(), label: label }); return x; });
      say(label + ' přidáno do ranního checklistu, od zítřka', null, function () { go('morning'); });
    }
  });
  return [m.rows, el('div', add), ui.text({ kind: 'last', text: 'Změny platí od příštího rána, dnešní seznam upravíš na ranní obrazovce. Kacey položku přidá, když si o ni řekneš.' })];
}

/** Nastavení's row "Ranní checklist, 6 položek" opens the list in a window. */
function checklistWindow() {
  var m = { count: el('span'), sheet: true };
  var sheet = ui.sheet({
    title: 'Ranní checklist',
    mount: function (body) { checklistEditor(m).forEach(function (n) { body.appendChild(n); }); },
    actions: [{ label: 'Hotovo', kind: 'accent' }],
    onClose: function () { mounts.checklist = mounts.checklist.filter(function (x) { return x !== m; }); }
  });
  m.host = sheet.el;
  mounts.checklist.push(m);
  renderOne('checklist', m);
}

/** Mount one of the three into `host`. `slot`: in Nastavení, where the checklist is a row that opens a window. */
export function mountControl(kind, host, slot) {
  var m = { host: host };
  if (kind === 'settings') {
    m.rows = el('div.lines');
    host.appendChild(el('h2.sideh', 'Noc a ráno'));
    host.appendChild(m.rows);
  } else if (kind === 'status') {
    m.rows = ui.readout({});
    host.appendChild(el('h2.sideh', 'Stav noci'));
    host.appendChild(m.rows);
    host.appendChild(el('div.row', ui.button({ label: 'Spustit noční běh teď', class: 'ctrl__runnight', onClick: function () { runNow(false); } })));
  } else if (kind === 'checklist') {
    m.count = el('span.muted-3');
    if (slot) {
      m.rows = null;
      host.appendChild(el('div.lines', [
        ui.row({ title: 'Ranní checklist', trailing: m.count, onClick: checklistWindow }),
        ui.row({ title: 'Jak to vypadá ráno', trailing: 'otevřít', onClick: function () { go('morning'); } })
      ]));
    } else {
      host.appendChild(el('h2.sideh', ['Ranní checklist', m.count,
        ui.button({ label: 'Jak to vypadá ráno', kind: 'link', onClick: function () { go('morning'); } })]));
      checklistEditor(m).forEach(function (n) { host.appendChild(n); });
    }
  }
  mounts[kind].push(m);
  renderOne(kind, m);
  return m;
}

export function unmountControl(kind, host) {
  mounts[kind] = mounts[kind].filter(function (m) { return m.host !== host; });
  while (host.firstChild) host.removeChild(host.firstChild);
}

export function initControls() {
  onNight(function (what) {
    if (what === 'state') renderAll('status');
    if (what === 'settings') { renderAll('settings'); renderAll('status'); }
  });
  store.onChange(function () { renderAll('checklist'); });
}
