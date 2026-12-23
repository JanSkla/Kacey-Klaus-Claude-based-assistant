/* =========================================================================
   THE MORNING SCREEN.

   What the bedside kiosk shows when the room lights reach their brightest
   white (docs/DREAM.md §12). The whole window, legible from bed: the sky with
   the time, the brief read aloud line by line, the checklist in big targets,
   and the day, with what the night's rules added.

   The server starts it with a `morning` frame. Only the kiosk page (?kiosk=1)
   opens it and plays by itself, and it acknowledges, which is how the server
   knows the brief was delivered. Any other page gets a toast offering to open
   it — a phone left open at 07:00 must not start talking too.
   ========================================================================= */

import {
  $, el, fill, ui, KIOSK, store, go, currentView, say, linePlayer, due, isPhone, checklist, voice
} from '/js/sdk/kit.js';
import { night, onNight, loadMorning, tickMorning, morningIdle, loadProposals, loadRules, editMorningToday } from './nightapi.js';
import { renderRows, addRow } from './checkedit.js';
import { use, send, badge, onEvent, alive, onEnter } from './host.js';

var makeLinePlayer = linePlayer.make, clockText = linePlayer.clockText;
var parseDue = due.parseDue, vTime = due.vTime;
var newKey = checklist.newKey, MAX_ITEMS = checklist.MAX_ITEMS;
var primeTTS = voice.prime, feedTTS = voice.feed, flushTTS = voice.flush;
var sendFrame = send;

/* The calendar plugin's client service calendar.v1 (the day's lines and today's
   timed events; without the plugin, nothing) and the tasks plugin's tasks.v1. */
function todayEvents() {
  var s = use('calendar.v1');
  return s && s.todayEvents ? s.todayEvents() : [];
}
function tasks() { var s = use('tasks.v1'); return s ? s.tasks() : (store.data.tasks || []); }


var player = makeLinePlayer(function (what) {
  render();
  if (what === 'end') renderPlayer();
});
var clockTimer = 0;
var saidDone = false;
var finished = false;      // "Hotovo" was pressed: the good-bye shows even with something left
var editor = null;         // the checklist window { rows, close }: the brief waits
var lights = null;         // GET /api/lights/state, for the bar

var DAYS = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];
var MONTHS = ['ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];

function hm(d) { return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }

/** On the screens "6:40", in a value "06:40". */
function hm1(d) { return hm(d).replace(/^0/, ''); }

function rec() { return night.morningRec; }

/* ---- the morning frame ------------------------------------------------------ */

function onMorningFrame(m) {
  if (!m) return;
  saidDone = false;
  finished = false;
  player.setLines(m.lines || [], m.audio || []);
  if (KIOSK || m.manual) {
    go('morning');
    if ((m.lines || []).length) {
      player.play(true);
      sendFrame({ type: 'morning_ack', logical_date: m.logical_date });
    }
  } else {
    say('Ráno je připravené.', { label: 'Otevřít', run: function () { go('morning'); } });
  }
  loadMorning();
  loadProposals();
}

/* ---- rendering ---------------------------------------------------------------- */

/* "úterý 22. prosince" and under it "2 °C, odpoledne déšť. Světla na 96 %, bílá". */
function renderClock() {
  var now = new Date(), w = rec() && rec().weather;
  $('mClock').textContent = $('mDoneClock').textContent = hm1(now);
  $('mDate').textContent = DAYS[now.getDay()] + ' ' + now.getDate() + '. ' + MONTHS[now.getMonth()];
  var wx = w ? [w.temp_c != null ? w.temp_c + ' °C' : null, w.summary_day].filter(Boolean).join(', ') : '';
  var lt = !lights || !lights.ok || !lights.known ? 'Světla neodpovídají'
    : lights.on ? 'Světla na ' + lights.brightness + ' %' + (lights.mode === 'white' ? ', bílá' : lights.mode ? ', barva' : '')
    : 'Světla nesvítí';
  $('mAround').textContent = [wx, lt].filter(Boolean).join('. ');
}

function loadLights() {
  fetch('/api/lights/state', { cache: 'no-store' }).then(function (r) { return r.json(); })
    .then(function (st) { lights = st; renderClock(); })
    .catch(function () { lights = null; renderClock(); });
}

function renderPlayer() {
  var lines = player.lines(), index = player.index(), over = player.finished(), playing = player.playing();
  var started = playing || index > 0;
  fill($('mLines'), lines.length ? lines.map(function (text, i) {
    return el('button.mline' + (i === index && !over && started ? '.is-current' : ''), {
      type: 'button', title: 'Přečíst odtud', onclick: function () { player.jump(i); }
    }, text);
  }) : el('p.muted-3', 'Brief na dnešek není, noční běh ho nenapsal.'));
  $('mPlay').textContent = playing ? 'Pauza' : over ? 'Přehrát znovu' : 'Přehrát';
  $('mPlay').disabled = $('mReplay').disabled = !lines.length;
  $('mPos').textContent = !lines.length ? '' : over ? lines.length + '/' + lines.length : started ? (index + 1) + '/' + lines.length : '';
  var total = player.totalSeconds(), done = player.elapsedSeconds();
  $('mPlayClock').textContent = !lines.length ? '' : started && !over ? clockText(done) + ' z ' + clockText(total) : clockText(total);
}

function items() {
  var r = rec();
  return r && r.items ? r.items : [];
}

/* "1 přijato, zbývá 2"; decided: "2 návrhy rozhodnuté". */
function proposalLabel(i) {
  var tally = [];
  if (i.accepted) tally.push(i.accepted + ' přijato');
  if (i.rejected) tally.push(i.rejected + ' zamítnuto');
  if (i.done) return 'Návrhy od Kacey: ' + (tally.join(', ') || 'rozhodnuto');
  return (isPhone() ? 'Projít návrhy (' : 'Projít návrhy od Kacey (') + i.pending + ')' + (tally.length ? ', ' + tally.join(', ') : '');
}

function renderChecklist() {
  var list = items();
  $('mCount').textContent = list.filter(function (i) { return i.done; }).length + '/' + list.length;
  fill($('mCheck'), list.filter(function (i) { return i.key !== 'proposals'; }).map(function (i) {
    return el('button.checkitem' + (i.done ? '.is-done' : ''), {
      type: 'button', 'aria-pressed': String(!!i.done),
      onclick: function () { tickMorning(i.key, !i.done).catch(function (e) { say(e.message); }); }
    }, [el('span.check', { 'aria-hidden': 'true', 'aria-pressed': String(!!i.done) }), el('span', i.label)]);
  }));
  var p = list.filter(function (i) { return i.key === 'proposals'; })[0];
  $('mProposals').hidden = !p;
  if (p) $('mProposals').textContent = proposalLabel(p);
}

/* ---- Dnes: the day's lines (calendar.v1 renderAgenda), with today's tasks; a
   task a rule made says which ruleset ("pravidlo Domácnost"). ---- */

/** The ruleset a rule-made task came from: "Domácnost". */
function rulesetOf(task) {
  var sets = night.rulesets || [];
  for (var i = 0; i < sets.length; i++) {
    for (var j = 0; j < sets[i].rules.length; j++) if (sets[i].rules[j].id === task.rule_id) return sets[i].name;
  }
  return '';
}

function renderToday() {
  var s = use('calendar.v1');
  if (s && s.renderAgenda) s.renderAgenda($('mToday'), { tasks: true, ruleName: rulesetOf });
  else fill($('mToday'), el('p.muted-3', 'Kalendář je vypnutý.'));
}

/* ---- the checklist window ----------------------------------------------------------
   Today's list, changed at once (POST /api/morning/today). An item for every
   morning changes the default list too (the app section `morning`, the same
   list as Nastavení → Ranní checklist); "jen dnes" ones live on today only. */

function editable() { return items().filter(function (i) { return !i.auto && i.key !== 'proposals'; }); }

function saveToday(list) {
  return editMorningToday(list.map(function (i) { return { key: i.key, label: i.label, once: !!i.once }; }))
    .catch(function (e) { say('Nepovedlo se: ' + e.message); });
}

function patchDefaults(fn) {
  store.patch('morning', function (m) {
    var cur = m || { items: [], once: [] };
    return fn({ items: cur.items.slice(), once: cur.once.slice() });
  });
}

/** Today's every-morning items in their new order, then those the default list has and today does not. */
function followOrder(m, list) {
  var keys = list.filter(function (i) { return !i.once; }).map(function (i) { return i.key; });
  var byKey = {};
  m.items.forEach(function (i) { byKey[i.key] = i; });
  m.items = keys.filter(function (k) { return byKey[k]; }).map(function (k) { return byKey[k]; })
    .concat(m.items.filter(function (i) { return keys.indexOf(i.key) === -1; }));
  return m;
}

function renderEditor() {
  if (!editor) return;
  var list = editable();
  renderRows(editor.rows, list, {
    badge: 'jen dnes',
    onRename: function (key, label) {
      saveToday(list.map(function (i) { return i.key === key ? Object.assign({}, i, { label: label }) : i; }));
      patchDefaults(function (m) {
        m.items = m.items.map(function (i) { return i.key === key ? { key: key, label: label } : i; });
        return m;
      });
    },
    onRemove: function (key) {
      var gone = list.filter(function (i) { return i.key === key; })[0];
      var beforeToday = list.slice(), beforeDefault = store.data.morning;
      saveToday(list.filter(function (i) { return i.key !== key; }));
      if (gone && !gone.once) patchDefaults(function (m) { m.items = m.items.filter(function (i) { return i.key !== key; }); return m; });
      say((gone ? gone.label : 'Položka') + ' odebráno z ranního checklistu', {
        label: 'Vrátit', run: function () { saveToday(beforeToday); store.patch('morning', beforeDefault); }
      });
    },
    onMove: function (key, to) {
      var fixed = list.filter(function (i) { return !i.once; });
      var from = fixed.findIndex(function (i) { return i.key === key; });
      if (from < 0) return;
      fixed.splice(to, 0, fixed.splice(from, 1)[0]);
      var next = fixed.concat(list.filter(function (i) { return i.once; }));
      saveToday(next);
      patchDefaults(function (m) { return followOrder(m, next); });
    }
  });
}

function openEditor() {
  player.play(false);             // the brief waits
  var rows = el('div.checkedit');
  var win = ui.sheet({
    title: 'Ranní checklist', onClose: function () { editor = null; },
    mount: function (body, close) {
      fill(body, [rows, addRow({
        once: 'Jen dnes', extra: ui.button({ label: 'Hotovo', kind: 'accent', onClick: close }),
        onAdd: function (label, once) {
          var list = editable();
          if (list.length >= MAX_ITEMS) { say('Checklist má už ' + MAX_ITEMS + ' položek.'); return; }
          var item = { key: newKey(), label: label, once: once };
          // A new every-morning item goes before today's one-offs.
          var fixed = list.filter(function (i) { return !i.once; }), extra = list.filter(function (i) { return i.once; });
          saveToday(once ? list.concat([item]) : fixed.concat([item], extra));
          if (!once) patchDefaults(function (m) { m.items.push({ key: item.key, label: label }); return m; });
        }
      })]);
    }
  });
  editor = { rows: rows, close: win.close };
  renderEditor();
}

/** What comes next today: the earliest future event or timed task. "zubař v 10:30". */
function nextThing() {
  var now = new Date();
  var nowM = now.getHours() * 60 + now.getMinutes();
  var list = todayEvents().filter(function (e) { return e.start > nowM; })
    .map(function (e) { return { at: e.start, title: e.title }; })
    .concat(tasks().filter(function (x) { var p = parseDue(x.due_at); return !x.done && p && p.time && new Date(x.due_at) > now; })
      .map(function (x) { var p = parseDue(x.due_at); return { at: p.minutes, title: x.label }; }))
    .sort(function (a, b) { return a.at - b.at; });
  var t = list[0];
  if (!t) return null;
  var hm2 = ('0' + Math.floor(t.at / 60)).slice(-2) + ':' + ('0' + (t.at % 60)).slice(-2);
  return t.title.charAt(0).toLowerCase() + t.title.slice(1) + ' ' + vTime(hm2);
}

/* ---- the rewrite note (1d) ------------------------------------------------ */

/* One change in words. Gender-neutral on purpose: the title can be anything
   ("Zubař", "Statistika", "Vyzvednout balík"), so no "se posunul/a/o". */
function changeWord(c, short) {
  var t = c.title;
  if (c.kind === 'moved') return short ? t + ' na ' + c.to : t + ' z ' + c.from + ' na ' + c.to;
  if (c.kind === 'added') return 'nově ' + t + (c.to === 'celý den' ? '' : ' ' + vTime(c.to));
  return 'odpadá ' + t + (c.from === 'celý den' ? '' : ' ' + vTime(c.from));
}

var rewriteOpen = false;

function renderRewrite(r) {
  var on = !!(r && r.rewritten_at), list = (r && r.changes) || [];
  var btn = $('mRewrite'), btnM = $('mRewriteM'), box = $('mRewriteList');
  btn.hidden = btnM.hidden = !on;
  box.hidden = !on || !rewriteOpen;
  if (!on) return;
  btn.textContent = 'Brief přepsán ' + vTime(hm(new Date(r.rewritten_at))).replace(' 0', ' ') + ', co se změnilo';
  btn.setAttribute('aria-expanded', String(rewriteOpen)); btnM.setAttribute('aria-expanded', String(rewriteOpen));
  fill(box, (list.length ? list.map(function (c) { return changeWord(c, false); }) : ['od noci se změnil kalendář nebo úkoly']).map(function (t) { return el('li', t); }));
}

function renderDone() {
  var r = rec(), done = !!(r && r.state === 'done'), show = done || finished;
  $('mLive').hidden = show;
  $('mDone').hidden = !show;
  renderRewrite(r);
  if (!show) return;
  var list = items(), next = nextThing();
  var mins = done && r.started_at && r.ended_at ? Math.round((new Date(r.ended_at) - new Date(r.started_at)) / 60000) : null;
  $('mDoneSummary').textContent = [
    list.length ? list.filter(function (i) { return i.done; }).length + '/' + list.length + (mins != null ? ' za ' + mins + ' min' : '') : '',
    next ? 'další: ' + next : ''].filter(Boolean).join(', ');
  // The server puts the screen out by itself only after everything is ticked.
  $('mDoneDark').hidden = !done;
  if (done && !saidDone && currentView() === 'morning' && KIOSK) {
    saidDone = true;
    primeTTS(); feedTTS('Hotovo, hezký den. '); flushTTS();
  }
}

function render() {
  if (!$('mLines') || currentView() !== 'morning') return;
  renderClock(); renderPlayer(); renderChecklist(); renderToday(); renderDone(); renderEditor();
}

/* ---- around the app ---------------------------------------------------------------
   The menu counts ("Ráno 3/7", "Pravidla 2 sady") and the night look:
   woken by the wake word between the sleep button and the morning, the whole
   interface dims (Claude Design 5c) — same surfaces, same accent, less light. */

function paintMenus() {
  var list = items();
  var done = list.filter(function (i) { return i.done; }).length;
  var m = list.length && rec() && rec().state !== 'pending' ? done + '/' + list.length : '';
  var n = (night.rulesets || []).length;
  var r = n ? (n === 1 ? '1 sada' : n <= 4 ? n + ' sady' : n + ' sad') : '';
  // Kacey 1 #fnMorningMeta / #moreMorningMeta / #fnRulesMeta: the generated nav entries' badges.
  badge('morning', m);
  badge('rules', r);
}

function paintNight() {
  var s = night.state && night.state.sleep;
  document.documentElement.classList.toggle('is-night', !!s && (s.state === 'asleep' || s.state === 'winding_down'));
}

/** The plugin is going away on this page: no dimming, no clock left behind. */
export function disposeMorning() {
  clearInterval(clockTimer);
  player.stop();
  document.documentElement.classList.remove('is-night');
}

/* ---- wiring ------------------------------------------------------------------- */

/** Before the view's markup exists: the frame, the menu counts and the night look. */
export function initMorningData() {
  loadRules();
  onNight(function () { paintMenus(); paintNight(); });
  onNight(function (what) {
    if (what === 'morning') onMorningFrame(night.morning);
    render();
  });
}

/** The view's markup is in (k.view mount). */
export function initMorning() {
  if (!$('mLines')) return;

  $('mPlay').addEventListener('click', function () { player.play(!player.playing()); });
  [$('mRewrite'), $('mRewriteM')].forEach(function (b) { b.addEventListener('click', function () { rewriteOpen = !rewriteOpen; renderDone(); }); });
  $('mEdit').addEventListener('click', openEditor);
  $('mSky').replaceWith(ui.sky({ class: 'morning__sun' }));
  $('mDoneSky').replaceWith(ui.sky({ size: 252 }));
  [].forEach.call(document.querySelectorAll('.view[data-view="morning"] [data-morning-done]'), function (b) {
    b.addEventListener('click', function () { player.play(false); finished = true; renderDone(); });
  });
  $('mReplay').addEventListener('click', function () { player.jump(player.finished() ? player.lines().length - 1 : player.index()); });
  $('mIdle').addEventListener('click', function () {
    morningIdle().catch(function () { /* the screen is the server's */ });
    go('main');
  });

  store.onChange(function () { if (alive()) render(); });
  // Back from the background (core/clock.js): the 15 s clock above slept too.
  onEvent('clock', function () { if (currentView() === 'morning') { renderClock(); renderToday(); } });
}

/** The view was left (k.view leave). */
export function leaveMorning() {
  clearInterval(clockTimer);
  player.stop();
  finished = false;
  if (editor) editor.close();
}

/** The view was entered (k.view enter). */
export function enterMorning() {
  if (!$('mLines')) return;
  clearInterval(clockTimer);
  clockTimer = setInterval(function () { if (!alive()) { clearInterval(clockTimer); return; } renderClock(); renderToday(); }, 15000);
  loadLights();
  // Opened by hand (the rail, Víc): show today's brief without playing it.
  loadMorning().then(function () {
    var r = rec();
    if (!player.lines().length && r && r.brief && r.brief.lines) player.setLines(r.brief.lines, r.brief.audio);
    render();
  });
  render();
}
