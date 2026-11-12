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

import { el, fill, store, say, go, checklist as cl } from '/js/sdk/kit.js';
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
  { key: 'enabled', type: 'switch', name: 'Noční běh', meta: 'po usnutí · kalendář 48 h + rutina' },
  { key: 'sleep_delay_min', type: 'step', name: 'Zpoždění po usnutí', meta: 'klid bez dotyku a hlasu',
    show: function (v) { return v + ' min'; }, step: function (v, d) { return Math.max(15, Math.min(180, v + d * 15)); } },
  { key: 'fallback_on', type: 'switch', name: 'Záložní běh', meta: 'když spánek nepřijde nebo běh selže' },
  { key: 'morning_end', type: 'step', name: 'Konec rána bez interakce', meta: 'ranní obrazovka zhasne',
    show: function (v) { return v; }, step: function (v, d) { return hhmmPlus(v, d * 30); } },
  { key: 'screen_idle_min', type: 'step', name: 'Uspání obrazovky', meta: 'mimo ráno, bez dotyku · poslední vteřiny stmívá',
    show: function (v) { return v + ' min'; }, step: function (v, d) { return Math.max(1, Math.min(15, v + d)); } },
  { key: 'lid_check', type: 'switch', name: 'Kontrola víka', meta: 'zavřené víko = brief nepřehrát, jen uložit' }
];

function nightRow(row) {
  var s = nightSettings();
  var v = s[row.key];
  var control = row.type === 'switch'
    ? [
        el('span.srow__state' + (v ? '.is-on' : ''), v ? 'zapnuto' : 'vypnuto'),
        el('button.switch', {
          type: 'button', 'aria-pressed': String(!!v), 'aria-label': 'Přepnout ' + row.name,
          onclick: function () { setNight(row.key, !v); }
        }, el('span.switch__knob'))
      ]
    : [el('span.srow__step', [
        el('button.btn.btn--sm', { type: 'button', 'aria-label': 'Méně', onclick: function () { setNight(row.key, row.step(v, -1)); } }, '−'),
        el('span.srow__value.num', row.show(v)),
        el('button.btn.btn--sm', { type: 'button', 'aria-label': 'Více', onclick: function () { setNight(row.key, row.step(v, 1)); } }, '+')
      ])];
  // "Záložní běh 04:00": the name carries the hour that is set.
  var name = row.key === 'fallback_on' ? row.name + ' ' + s.fallback : row.name;
  return el('div.srow', [el('span.srow__text', [el('b', name), el('em', row.meta)])].concat(control));
}

/** "dnes", "včera" or "6. 10." */
function dayWord(isoOrDate) {
  var d = new Date(String(isoOrDate).length === 10 ? isoOrDate + 'T12:00' : isoOrDate);
  var a = new Date(d); a.setHours(0, 0, 0, 0);
  var t = new Date(); t.setHours(0, 0, 0, 0);
  var ago = Math.round((t - a) / 864e5);
  return ago === 0 ? 'dnes' : ago === 1 ? 'včera' : d.getDate() + '. ' + (d.getMonth() + 1) + '.';
}

function lightsPort() { return '8080'; }   // lightsd's own port on the host; pages reach it at /lights/

function hm(iso) {
  if (!iso) return '—';
  var d = new Date(iso);
  return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
}

function stateRows() {
  var n = night.state;
  if (!n) return [['STAV', 'server nehlásí noc', 'warn']];
  var sc = n.screen || {}, sl = n.sleep || {}, run = n.run || {}, last = run.last, ls = n.lightsd || {};
  var sleepText = sl.state === 'asleep' ? 'potvrzen ' + hm(sl.since)
    : sl.state === 'winding_down' ? 'usíná do ' + hm(sl.until)
    : 'vzhůru' + (sl.reason === 'sunrise' ? ' · svítání' : '');
  // "dnes 00:11 · ok · 41 s"
  var secs = last && last.started_at && last.finished_at ? Math.round((new Date(last.finished_at) - new Date(last.started_at)) / 1000) : null;
  var lastText = last
    ? dayWord(last.started_at || last.logical_date) + ' ' + hm(last.started_at) + ' · ' +
      (last.status === 'done' ? 'ok' : last.status === 'failed' ? 'selhal' : 'běží') + (secs != null && last.status !== 'running' ? ' · ' + secs + ' s' : '')
    : 'zatím žádný';
  // "off · probudí svítání" when the screen is off and the sunrise will wake it.
  var scWord = sc.state === 'off' && ls.wake_at ? 'off · probudí svítání'
    : (sc.state && sc.state !== 'unknown' ? sc.state : 'neznámý') + (sc.reason ? ' · ' + sc.reason : '');
  return [
    ['SCREEN', scWord + (sc.backend === 'none' ? ' · neřízeno' : ''), sc.backend === 'none' ? 'warn' : null],
    ['LID', { open: 'otevřené', closed: 'zavřené', unknown: 'neznámé' }[sc.lid] || '—', sc.lid === 'closed' ? 'warn' : sc.lid === 'open' ? 'ok' : null],
    ['SLEEP', sleepText],
    ['LAST RUN', lastText, last ? (last.status === 'done' ? 'ok' : last.status === 'failed' ? 'bad' : null) : null],
    ['NEXT RUN', run.running ? 'běží pro ' + run.running : 'po usnutí' + (nightSettings().fallback_on ? ' · záloha ' + ((run.next && run.next.fallback) || '04:00') : '')],
    ['SVÍTÁNÍ', ls.wake_at ? ls.wake_at + ' · lightsd :' + lightsPort() : 'lightsd ' + (ls.mode === 'down' ? 'nedostupné' : '—'), ls.mode === 'down' ? 'warn' : null]
  ];
}

function runNow(force) {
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
  m.count.textContent = itemsWord(c.items.length) + (c.once.length ? ' · ' + c.once.length + ' jen zítra' : '');
  renderRows(m.rows, rows, {
    variant: 'ctrl',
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
  else if (kind === 'status') {
    fill(m.rows, stateRows().map(function (r) {
      var attrs = {};
      if (r[2] === 'warn') attrs['data-warn'] = '';
      if (r[2] === 'bad') attrs['data-bad'] = '';
      if (r[2] === 'ok') attrs['data-ok'] = '';
      return el('div.readout__row', [el('dt', r[0]), el('dd', attrs, r[1])]);
    }));
  } else if (kind === 'checklist') renderChecklistInto(m);
}

function renderAll(kind) {
  if (!alive()) return;
  (kind ? [kind] : ['settings', 'status', 'checklist']).forEach(function (k) {
    mounts[k].forEach(function (m) { renderOne(k, m); });
  });
}

/** Mount one of the three into `host` (a block slot, a layout cell, a settings group). */
export function mountControl(kind, host) {
  var m = { host: host };
  if (kind === 'settings') {
    m.rows = el('div');
    host.appendChild(el('div.nm-ctrl', [el('h3.subhead', 'Noc a ráno'), m.rows]));
  } else if (kind === 'status') {
    m.rows = el('dl.readout');
    host.appendChild(el('div.nm-ctrl', [
      el('h3.subhead', 'Stav noci'), m.rows,
      el('button.btn.btn--block.ctrl__runnight', { type: 'button', onclick: function () { runNow(false); } }, 'Spustit noční běh teď')
    ]));
  } else if (kind === 'checklist') {
    m.count = el('span.subhead__meta');
    m.rows = el('div.checkedit.checkedit--ctrl');
    var add = addRow({
      variant: 'ctrl',
      onAdd: function (label) {
        if (checklist().items.length >= MAX_ITEMS) { say('Checklist má už ' + MAX_ITEMS + ' položek.'); return; }
        patchChecklist(function (x) { x.items.push({ key: newKey(), label: label }); return x; });
        say(label + ' přidáno do ranního checklistu · od zítřka', null, function () { go('morning'); });
      }
    });
    host.appendChild(el('div.nm-ctrl', [
      el('h3.subhead.subhead--row', ['Ranní checklist ', m.count,
        el('button.link.push', { type: 'button', onclick: function () { go('morning'); } }, 'Jak to vypadá ráno')]),
      m.rows, el('div', add),
      el('p.srow__note.srow__note--sm', 'Změny platí od příštího rána; upravit to jde i přímo na ranní obrazovce. Kacey položku přidá i z konverzace — co má platit jen na jedno ráno, nese štítek „jen zítra“. „Projít návrhy od Kacey“ se přidá samo, když nějaké návrhy jsou.')
    ]));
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
