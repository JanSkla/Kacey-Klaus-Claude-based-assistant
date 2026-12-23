/* =========================================================================
   night-and-morning — client entry (Kacey 1: views/brief.js, morning.js,
   proposals.js, rules.js, nightview.js, net/nightapi.js, ui/checkedit.js,
   core/rulewords.js, the Controller's "Noc a ráno" / "Stav noci" / "Ranní
   checklist" groups, protocol.js's night_state / morning frames).

   Surfaces:
     views      brief (Ranní brief), morning (Ráno — the bedside morning
                screen, full bleed), rules (Pravidla), proposals (Návrhy —
                full bleed, no nav entry: reached from the morning)
     takeover   night — the night view (the wake word from bed), above
                every layout while sleep.night_wake is set
     blocks     settings (Noc a ráno), status (Stav noci + run now),
                checklist (Ranní checklist) — the Controller's block slots
     settings   the same three on the Pluginy page (two groups)
   Frames: night_state, morning (server → page); morning_ack (page → server).
   Client service night.v1 (the tasks plugin's "why" panel): { night,
   editRule(id), ruleOrigin(rule, setName) }.
   ========================================================================= */

import { bind, ruleOrigin, onEvent } from './host.js';
import {
  night, receiveNightState, receiveMorning, receiveSettings, refresh, loadSettings, loadProposals
} from './nightapi.js';
import { initBrief, enterBrief, leaveBrief, disposeBrief } from './brief.js';
import { initMorningData, initMorning, enterMorning, leaveMorning, disposeMorning } from './morning.js';
import { initProposals, enterProposals } from './proposals.js';
import { initRules, enterRules, editRule } from './rules.js';
import { initNightView, mountNightView, disposeNightView } from './nightview.js';
import { initControls, mountControl, unmountControl } from './controls.js';

function loadState() {
  return fetch('/api/night', { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (s) { if (s) receiveNightState(s); })
    .catch(function () { /* the next night_state frame brings it */ });
}

export default function register(k) {
  bind(k);

  /* ---- data: frames, events, the first fetch ------------------------------ */
  k.on('night_state', function (frame) { receiveNightState(frame); });
  k.on('morning', function (frame) { receiveMorning(frame); });
  // Rules and proposals changed (Kacey's tools, a decision, the night run, expiry): reload them.
  onEvent('app_changed', function (msg) {
    if (msg && (msg.section === 'rules' || msg.section === 'proposals')) refresh(msg.section);
  });
  onEvent('night-and-morning.settings', function (p) { receiveSettings(p); });
  // A (re)connected socket: the server no longer pushes night_state on connect.
  onEvent('net:ready', function () { loadState(); });

  /* The tasks plugin's "why" panel: the night state, the rule editor, the rule words. */
  k.provide('night.v1', { get night() { return night; }, editRule: editRule, ruleOrigin: ruleOrigin });

  initMorningData();
  initControls();

  /* ---- views ------------------------------------------------------------------ */
  k.view({
    id: 'brief', template: './brief.html', css: './view.css', className: 'view--sides',
    mount: function () { initBrief(); },
    enter: function () { enterBrief(); },
    leave: function () { leaveBrief(); },
    unmount: function () { disposeBrief(); }
  });
  k.view({
    id: 'morning', template: './morning.html', css: './view.css', className: 'view--bleed',
    mount: function () { initMorning(); },
    enter: function () { enterMorning(); },
    leave: function () { leaveMorning(); },
    unmount: function () { disposeMorning(); }
  });
  k.view({
    id: 'proposals', template: './proposals.html', css: './view.css', className: 'view--full',
    mount: function () { initProposals(); },
    enter: function () { enterProposals(); }
  });
  k.view({
    id: 'rules', template: './rules.html', css: './view.css', className: 'view--sides',
    mount: function () { initRules(); },
    enter: function () { enterRules(); }
  });

  /* ---- the night view (takeover) ---------------------------------------------- */
  k.takeover({ id: 'night', priority: 90, mount: function (host) { mountNightView(host); } });
  initNightView(function () { k.takeovers.show('night'); }, function () { k.takeovers.hide('night'); });
  k.onDispose(disposeNightView);
  k.onDispose(disposeMorning);

  /* ---- the controls: blocks (the Controller's slots, layouts) and settings groups ---- */
  ['settings', 'status', 'checklist'].forEach(function (kind) {
    k.block({
      id: kind,
      mount: function (host, opts) { mountControl(kind, host, !!(opts && opts.size === 'slot')); },
      unmount: function (host) { unmountControl(kind, host); }
    });
  });
  k.settingsGroup({
    id: 'night',
    mount: function (host) { mountControl('settings', host); mountControl('status', host); },
    unmount: function (host) { unmountControl('settings', host); unmountControl('status', host); }
  });
  k.settingsGroup({
    id: 'checklist',
    mount: function (host) { mountControl('checklist', host); },
    unmount: function (host) { unmountControl('checklist', host); }
  });

  loadSettings();
  loadState();
  loadProposals();
}
