/* =========================================================================
   THE RULES EDITOR.

   The night routine's rules (docs/DREAM.md §8): "when the calendar or the
   routine has X, create task Y at time Z". On the web the rulesets and their
   rules on the left, the editor in the middle, a live 7-day preview on the
   right; the phone has the three under each other and scrolls to the editor.

   The server validates with the same schema Kacey's rule_upsert tool uses,
   and the preview is the same function the night run executes — so what the
   preview shows is what the night will create. Kacey can also write rules by
   talking; they appear here through app_changed.
   ========================================================================= */

import { $, el, fill, ui, routineCats, isPhone, go, currentView, say } from '/js/sdk/kit.js';
import { ruleSummary, note } from './host.js';
import {
  night, onNight, loadRules, saveRule, deleteRule, saveRuleset, previewRule, closeOffer
} from './nightapi.js';

var CATS = routineCats.CATS;
var CATEGORY_KEYS = routineCats.CATEGORY_KEYS;

var setId = null;          // the ruleset open on the left
var ruleId = null;         // the rule in the editor; 'new' for an unsaved one; null for none
var draft = null;          // the editor's working copy
var saved = null;          // JSON of what is stored, to tell "uloženo" from "neuloženo"
var previewTimer = 0;
var previewSeq = 0;
var deleteArmed = 0;
var offerKind = null;      // the rule being written came from a learning-loop offer (§13)
var afterSave = null;      // what the offer wants once the rule is saved (back to the cards)

var TIMING = [
  { key: 'evening_before', label: 'Večer předem', at: '20:00' },
  { key: 'morning_of', label: 'Ráno v den', at: '07:00' },
  { key: 'before_start', label: 'Minut před' }
];
/* No "—": tapping the pressed length clears it (no duration). */
var LENGTHS = [5, 10, 15, 30];

/* ---- the model --------------------------------------------------------------- */

function sets() { return night.rulesets || []; }
function currentSet() { return sets().find(function (s) { return s.id === setId; }) || null; }
function findRule(id) {
  for (var i = 0; i < sets().length; i++) {
    var r = sets()[i].rules.find(function (x) { return x.id === id; });
    if (r) return r;
  }
  return null;
}

function blankRule(name) {
  return {
    name: name || 'Nové pravidlo', enabled: true,
    trigger: { sources: ['calendar'], calendar_match: [] },
    timing: { anchor: 'evening_before', at: '20:00' },
    task: { label: '' }
  };
}

function toDraft(rule) {
  var t = rule.trigger || {}, tm = rule.timing || {}, k = rule.task || {};
  return {
    name: rule.name || '',
    enabled: rule.enabled !== false,
    sources: (t.sources || ['calendar']).slice(),
    kw: (t.calendar_match || []).slice(),
    cat: t.routine_category || 'gym',
    noteKw: (t.routine_note_match || []).slice(),
    beforeOn: !!t.starts_before,
    before: t.starts_before || '10:00',
    anchor: tm.anchor || 'evening_before',
    at: tm.at || (TIMING.find(function (x) { return x.key === tm.anchor; }) || TIMING[0]).at || '20:00',
    offset: tm.offset_min == null ? 60 : tm.offset_min,
    label: k.label || '',
    meta: k.meta || '',
    duration: k.duration_min || null,
    items: (k.checklist || []).slice()
  };
}

/** The draft as the server's rule shape. */
function payload(d) {
  var trigger = { sources: d.sources.slice() };
  if (d.sources.indexOf('calendar') !== -1) trigger.calendar_match = d.kw.slice();
  if (d.sources.indexOf('routine') !== -1) {
    trigger.routine_category = d.cat;
    if (d.noteKw.length) trigger.routine_note_match = d.noteKw.slice();
  }
  if (d.beforeOn && d.before) trigger.starts_before = d.before;
  var timing = { anchor: d.anchor };
  if (d.anchor === 'before_start') timing.offset_min = Math.max(0, Math.min(1440, Number(d.offset) || 0));
  else timing.at = d.at;
  var task = { label: d.label.trim() };
  if (d.meta.trim()) task.meta = d.meta.trim();
  if (d.duration) task.duration_min = d.duration;
  if (d.items.length) task.checklist = d.items.slice();
  return { name: d.name.trim() || 'Pravidlo', enabled: d.enabled, trigger: trigger, timing: timing, task: task };
}

/** "Posilovna → večer předem 20:00 → Sbalit tašku" — the same words as the server's describeRule. */
function summary(rule) { return ruleSummary(rule); }

function isDirty() { return !!draft && JSON.stringify(payload(draft)) !== saved; }

function plural(n) { return n === 1 ? '1 pravidlo' : n >= 2 && n <= 4 ? n + ' pravidla' : n + ' pravidel'; }

/* ---- opening things ---------------------------------------------------------------- */

/** The phone's editor is under the lists: go there. */
function showEditor() {
  if (isPhone()) $('rEditor').scrollIntoView({ block: 'start' });
}

function openSet(id) {
  setId = id;
  renderLists();
}

/** Open a stored rule, or 'new' with its name. */
function openRule(id, name) {
  // Switching away drops unsaved edits; say so rather than lose them silently.
  if (isDirty() && id !== ruleId) say('Neuložené úpravy pravidla „' + draft.name + '“ zahozeny.');
  var rule = id === 'new' ? blankRule(name) : findRule(id);
  if (!rule) return;
  ruleId = id;
  draft = toDraft(rule);
  saved = id === 'new' ? null : JSON.stringify(payload(draft));
  deleteArmed = 0;
  renderAll();
  schedulePreview();
  showEditor();
}

/* A name asked for in a window: a new set, a new rule. */
function askName(o) {
  ui.sheet({
    title: o.title,
    mount: function (body, close) {
      var name = ui.field({ label: o.label, placeholder: o.hint, onEnter: done });
      function done() {
        var v = name.control.value.trim();
        if (!v) { name.update({ error: 'Nejdřív to pojmenuj.' }); name.control.focus(); return; }
        close();
        o.onDone(v);
      }
      fill(body, [name, el('div.row', [ui.button({ label: o.action, kind: 'accent', onClick: done }), ui.button({ label: 'Zrušit', kind: 'link', onClick: close })])]);
      name.control.focus();
    }
  });
}

/* ---- rendering ----------------------------------------------------------------------- */

function switchFor(on, label, save) {
  return ui['switch']({ on: on, label: label, onChange: function (v) { return save(v).catch(function (e) { say(e.message); throw e; }); } });
}

function renderLists() {
  var list = sets();
  if (setId && !currentSet()) setId = null;
  if (!setId && list.length) setId = list[0].id;

  fill($('rSets'), list.length ? list.map(function (s) {
    return ui.row({
      title: s.name, meta: plural(s.rules.length) + (s.enabled ? '' : ', vypnutá'), class: s.id === setId ? 'is-current' : '',
      onClick: function () { openSet(s.id); },
      trailing: [
        switchFor(s.enabled, 'Zapnout sadu ' + s.name, function (on) { return saveRuleset(s.id, { enabled: on }); }),
        el('button.linkbtn', { type: 'button', 'aria-label': 'Otevřít sadu ' + s.name, onclick: function () { openSet(s.id); } }, 'Otevřít')
      ]
    });
  }) : el('p.muted-3', 'Žádná sada. Založ první, nebo řekni Kacey, co si má hlídat.'));

  var set = currentSet();
  var rows = set ? set.rules.slice() : [];
  // An unsaved new rule shows in its set's list while it is being written.
  if (set && ruleId === 'new' && draft) rows.push({ id: 'new', name: draft.name || 'Nové pravidlo', enabled: draft.enabled, draft: true });
  $('rSetTitle').textContent = set ? set.name : 'Pravidla';
  $('rCount').textContent = set ? String(set.rules.length) : '';
  $('rAddRule').disabled = !set;
  fill($('rRules'), set ? (rows.length ? rows.map(function (r) {
    return ui.row({
      title: r.name, meta: r.invalid ? 'neplatné: ' + r.invalid : summary(r.draft ? payload(draft) : r),
      class: (r.id === ruleId ? 'is-current' : '') + (r.invalid ? ' is-err' : ''),
      onClick: function () { openRule(r.id); },
      trailing: [switchFor(r.enabled, 'Zapnout pravidlo ' + r.name, function (on) {
        if (r.draft) { draft.enabled = on; renderAll(); return Promise.resolve(); }
        return saveRule(r.id, { enabled: on });
      })]
    });
  }) : el('p.muted-3', 'V sadě zatím nic není.')) : null);
}

/** "zubař, stomatolog" → its words, each once. */
function words(text) {
  return text.split(',').map(function (w) { return w.trim(); }).filter(function (w, i, all) { return w && all.indexOf(w) === i; });
}

/** A field shows the draft unless it is being typed in. */
function put(id, value) { if (document.activeElement !== $(id)) $(id).value = value; }

var parts = {};      // the editor's own controls: the segs, the categories, the switch

function change(fn) {
  // renderAll, not just the editor: an unsaved rule's row in the list reads the draft.
  return function () { fn.apply(null, arguments); renderAll(); schedulePreview(); };
}

/** The controls that are not plain fields, made once. */
function buildEditor() {
  parts.source = ui.seg({ label: 'Zdroj', options: [
    { value: 'calendar', label: 'Kalendář' }, { value: 'routine', label: 'Rutina' }, { value: 'both', label: 'Obojí' }
  ], onChange: change(function (v) { draft.sources = v === 'both' ? ['calendar', 'routine'] : [v]; }) });
  parts.cats = ui.chips({ label: 'Kategorie rutiny', options: CATEGORY_KEYS.map(function (k) { return { value: k, label: CATS[k].label, color: CATS[k].color }; }),
    onChange: change(function (v) { if (v) draft.cat = v; }) });
  parts.before = ui['switch']({ label: 'Jen když začíná před', onChange: change(function (v) { draft.beforeOn = v; }) });
  parts.timing = ui.seg({ label: 'Načasování', options: TIMING.map(function (t) { return { value: t.key, label: t.label }; }), onChange: change(function (v) {
    draft.anchor = v;
    var t = TIMING.find(function (x) { return x.key === v; });
    if (t && t.at) draft.at = t.at;
  }) });
  $('rSource').appendChild(parts.source);
  $('rCats').appendChild(parts.cats);
  $('rBeforeOn').appendChild(ui.setting({ title: 'Jen když začíná před', control: parts.before }));
  $('rTiming').appendChild(parts.timing);
}

function renderEditor() {
  var has = !!draft;
  $('rForm').hidden = !has;
  $('rNone').hidden = has;
  if (!has) { renderPreview(null); return; }
  var d = draft;

  put('rName', d.name);
  $('rSaved').textContent = ruleId === 'new' || isDirty() ? 'neuložené' : 'uložené';
  parts.source.update({ value: d.sources.length === 2 ? 'both' : d.sources[0] });

  $('rKwBox').hidden = d.sources.indexOf('calendar') === -1;
  $('rCatBox').hidden = d.sources.indexOf('routine') === -1;
  put('rKw', d.kw.join(', '));
  put('rNoteKw', d.noteKw.join(', '));
  parts.cats.update({ value: d.cat });

  parts.before.update({ on: d.beforeOn });
  $('rBeforeBox').hidden = !d.beforeOn;
  put('rBefore', d.before);

  parts.timing.update({ value: d.anchor });
  $('rAtBox').hidden = d.anchor === 'before_start';
  $('rOffsetBox').hidden = d.anchor !== 'before_start';
  put('rAt', d.at);
  put('rOffset', d.offset);

  put('rTask', d.label);
  put('rMeta', d.meta);
  // Tapping the pressed length clears it: a rule may have none.
  fill($('rLen'), el('div.seg', { role: 'group', 'aria-label': 'Délka' }, LENGTHS.map(function (n) {
    return el('button.seg__opt', { type: 'button', 'aria-pressed': String(d.duration === n), onclick: change(function () { d.duration = d.duration === n ? null : n; }) }, n + ' min');
  })));

  fill($('rItems'), d.items.map(function (label, i) {
    return ui.row({ title: label, trailing: [
      el('button.linkbtn', { type: 'button', 'aria-label': 'Odebrat ' + label, onclick: change(function () { d.items.splice(i, 1); }) }, 'Odebrat')
    ] });
  }));

  $('rDelete').hidden = ruleId === 'new';
  $('rDelete').textContent = deleteArmed ? 'Opravdu smazat?' : 'Smazat pravidlo';
}

/* ---- the preview -------------------------------------------------------------------
   Debounced: typing a keyword letter by letter must not become a request per
   letter. The sequence number drops an answer that arrives after a newer one. */

function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(runPreview, 350);
}

function runPreview() {
  if (!draft) return;
  var body = payload(draft);
  var nameless = !body.task.label;
  // Without a task name nothing would be made; preview anyway, to say where it would land.
  if (nameless) body.task.label = '…';
  var seq = ++previewSeq;
  previewRule({ rule: body, days: 7 }).then(function (items) {
    if (seq !== previewSeq) return;
    if (nameless) renderPreview([], 'Zatím nic, úkol nemá název.' + wouldFit(body, items));
    else renderPreview(items);
  }).catch(function (e) {
    if (seq === previewSeq) renderPreview([], 'Pravidlo ještě nedává smysl: ' + e.message);
  });
}

var WD = ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So'];

function wdOf(stamp) {
  var p = stamp.split(/[-T]/).map(Number);
  return WD[new Date(p[0], p[1] - 1, p[2], 12).getDay()];
}

/** " Rutina Pohyb s „běh“ v poznámce by sedla na po, st a pá 06:45." — for a rule without a task name. */
function wouldFit(rule, items) {
  var hits = (items || []).filter(function (i) { return i.status !== 'skipped' && i.status !== 'suppressed'; })
    .sort(function (a, b) { return a.due_at < b.due_at ? -1 : 1; });
  if (!hits.length) return '';
  var t = rule.trigger;
  var subject = t.sources.indexOf('calendar') !== -1
    ? 'Událost „' + ((t.calendar_match || [])[0] || '…') + '“'
    : 'Rutina ' + CATS[t.routine_category].label + ((t.routine_note_match || [])[0] ? ' s „' + t.routine_note_match[0] + '“ v poznámce' : '');
  var days = [];
  hits.forEach(function (i) { var w = wdOf(i.due_at).toLowerCase(); if (days.indexOf(w) === -1) days.push(w); });
  var dayText = days.length > 1 ? days.slice(0, -1).join(', ') + ' a ' + days[days.length - 1] : days[0];
  var times = hits.map(function (i) { return i.due_at.slice(11, 16); });
  var same = times[0] && times.every(function (x) { return x === times[0]; });
  return ' ' + subject + ' by sedla na ' + dayText + (same ? ' ' + times[0] : '') + '.';
}
function shortWhen(due) {
  var p = due.split(/[-T]/).map(Number);
  var d = new Date(p[0], p[1] - 1, p[2], 12);
  return WD[d.getDay()] + (due.length > 10 ? ' ' + due.slice(11, 16) : '');
}

/** What the task is about, short: "posilovna čt 07:00" (all day: "celý den"). */
function aboutWord(a) {
  if (!a) return '';
  var title = a.title ? a.title.charAt(0).toLowerCase() + a.title.slice(1) : '';
  return title + (a.start ? ' ' + wdOf(a.start).toLowerCase() + ' ' + (a.all_day ? 'celý den' : a.start.slice(11, 16)) : '');
}

function previewRows(items, why) {
  if (items === null) return [el('p.muted-3', 'Vyber pravidlo a tady uvidíš, co by vytvořilo.')];
  var shown = (items || []).filter(function (i) { return !(i.source === 'routine' && i.overlap && i.overlap.exact); })
    .sort(function (a, b) { return a.due_at < b.due_at ? -1 : 1; });
  if (!shown.length) return [el('p.muted-3', why || 'Nic. Zkontroluj klíčová slova proti tomu, jak se události v kalendáři jmenují.')];
  return shown.map(function (i) {
    // Turned away by "Jen když začíná před": shown, dimmed, never a task.
    if (i.status === 'skipped') return ui.row({ title: 'Přeskočeno', meta: aboutWord(i.about) + ', začíná po ' + (i.starts_before || ''), past: true });
    var flag = i.status === 'suppressed' ? ', smazáno, nevrátí se' : i.status === 'exists' ? ', už existuje' : '';
    return ui.row({ title: i.label, meta: (i.about ? 'k události ' + aboutWord(i.about) : '') + flag, past: i.status === 'suppressed', trailing: [shortWhen(i.due_at)] });
  });
}

function renderPreview(items, why) { fill($('rPreview'), previewRows(items, why)); }

function renderAll() {
  if (!$('rSets') || currentView() !== 'rules') return;
  renderLists();
  renderEditor();
}

/* ---- saving ------------------------------------------------------------------------ */

function save() {
  if (!draft) return;
  var body = payload(draft);
  if (!body.task.label) { say('Úkol potřebuje název.'); $('rTask').focus(); return; }
  if (ruleId === 'new') body.ruleset_id = setId;
  saveRule(ruleId === 'new' ? null : ruleId, body).then(function (b) {
    if (b.rule) { ruleId = b.rule.id; draft = toDraft(b.rule); saved = JSON.stringify(payload(draft)); }
    // Made from an offer: that kind is a rule now, and is not offered again.
    if (offerKind) { closeOffer(offerKind, 'ruled'); offerKind = null; }
    say('Pravidlo uloženo.');
    renderAll();
    schedulePreview();
    if (afterSave) { var then = afterSave; afterSave = null; then(); }
  }).catch(function (e) { say('Neuloženo: ' + e.message); });
}

function cancel() {
  if (ruleId === 'new') { ruleId = null; draft = null; saved = null; renderAll(); return; }
  openRule(ruleId);
}

function remove() {
  if (!ruleId || ruleId === 'new') return;
  if (!deleteArmed) {
    deleteArmed = setTimeout(function () { deleteArmed = 0; renderEditor(); }, 4000);
    renderEditor();
    return;
  }
  clearTimeout(deleteArmed); deleteArmed = 0;
  var name = draft.name;
  deleteRule(ruleId).then(function () {
    ruleId = null; draft = null; saved = null;
    say('Pravidlo „' + name + '“ smazáno. Úkoly, které už vytvořilo, zůstávají.');
    renderAll();
  }).catch(function (e) { say(e.message); });
}

/* ---- wiring --------------------------------------------------------------------------- */

export function initRules() {
  if (!$('rSets')) return;

  buildEditor();
  $('rNewSet').addEventListener('click', function () {
    askName({ title: 'Nová sada', label: 'Název sady', hint: 'Třeba Cestování', action: 'Vytvořit', onDone: function (name) {
      saveRuleset(null, { name: name }).then(function (b) { if (b.ruleset) openSet(b.ruleset.id); }).catch(function (e) { say(e.message); });
    } });
  });
  $('rAddRule').addEventListener('click', function () {
    if (setId) askName({ title: 'Nové pravidlo', label: 'Název pravidla', hint: 'Třeba Sbalit pas', action: 'Přidat', onDone: function (name) { openRule('new', name); } });
  });

  function typed(id, ev, fn) { $(id).addEventListener(ev, function () { fn($(id).value); renderAll(); schedulePreview(); }); }
  typed('rName', 'input', function (v) { draft.name = v; });
  typed('rKw', 'input', function (v) { draft.kw = words(v); });
  typed('rNoteKw', 'input', function (v) { draft.noteKw = words(v); });
  typed('rBefore', 'change', function (v) { draft.before = v; });
  typed('rAt', 'change', function (v) { draft.at = v; });
  typed('rOffset', 'input', function (v) { draft.offset = Number(v) || 0; });
  typed('rTask', 'input', function (v) { draft.label = v; });
  typed('rMeta', 'input', function (v) { draft.meta = v; });
  function addItem() {
    var v = $('rItemAdd').value.trim();
    if (v) draft.items.push(v);
    $('rItemAdd').value = '';
    $('rItemAdd').focus();
    renderAll();
  }
  $('rItemBtn').addEventListener('click', addItem);
  $('rItemAdd').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); addItem(); } });

  $('rSave').addEventListener('click', save);
  $('rCancel').addEventListener('click', cancel);
  $('rDelete').addEventListener('click', remove);

  /* "Říct pravidlo": the chat, with the sentence started. Kacey writes the
     rule with rule_upsert and it turns up here. */
  $('rSay').addEventListener('click', function () {
    go('main');
    var input = $('input');      // the chat composer
    if (input) { input.value = 'Když mám '; input.focus(); }
  });

  onNight(function (what) {
    if (what !== 'rules' || currentView() !== 'rules') return;
    // Kacey (or another page) changed the rules: keep the editor on its rule if it still exists.
    if (ruleId && ruleId !== 'new' && !findRule(ruleId)) { ruleId = null; draft = null; saved = null; }
    else if (ruleId && ruleId !== 'new' && !isDirty()) { draft = toDraft(findRule(ruleId)); saved = JSON.stringify(payload(draft)); }
    renderAll();
  });
}

/** The view was entered (index.js k.view enter). */
export function enterRules() {
  if (!$('rSets')) return;
  note('rules', 'co Kacey v noci připraví');
  loadRules().then(renderAll);
  renderAll();
}

/**
 * Open the editor on a new rule, prefilled — the learning loop's "Vytvořit
 * pravidlo" (§13). Saved through the same endpoint and schema as every rule.
 */
export function editRuleDraft(rule, kind, onSaved) {
  go('rules');
  loadRules().then(function () {
    if (!setId && sets().length) setId = sets()[0].id;
    ruleId = 'new';
    draft = toDraft(Object.assign({ enabled: true }, rule));
    saved = null;
    offerKind = kind || null;
    afterSave = onSaved || null;
    renderAll();
    schedulePreview();
    showEditor();
  });
}

/** Open the editor on one rule — the task row's "Upravit pravidlo". */
export function editRule(id) {
  go('rules');
  loadRules().then(function () {
    var r = findRule(id);
    if (!r) { say('To pravidlo už neexistuje.'); return; }
    setId = r.ruleset_id;
    openRule(id);
  });
}
