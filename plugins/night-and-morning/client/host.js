/* =========================================================================
   night-and-morning — the plugin's handle on its client ctx (`k`), for the
   modules moved from Kacey 1 that were written as singletons. index.js binds
   it in register(k); everything here is a no-op until then and after the
   plugin is disposed on this page (k.alive() false).
   ========================================================================= */

import { routineCats } from '/js/sdk/kit.js';
import { makeRuleWords } from '../shared/rulewords.js';

var k = null;

export function bind(kk) { k = kk; }
export function alive() { return !!k && k.alive(); }
/** A client service of another plugin (k.use): calendar.v1, tasks.v1. */
export function use(name) { return alive() ? k.use(name) : null; }
/** A declared client frame (morning_ack). */
export function send(frame) { return alive() ? k.send(frame) : false; }
/** The small text beside a view's nav entry ("3/7", "2 sady"). */
export function badge(view, text) { if (alive()) k.nav.badge(view, text); }
/** The few words beside a view's title in the header ("1/2"). */
export function note(view, text) { if (alive()) k.viewNote(view, text); }
/** A client bus event, unsubscribed with the plugin. */
export function onEvent(name, fn) { return k ? k.events.on(name, fn) : function () {}; }

/* The rule words over the skeleton's routine categories (shared/rulewords.js). */
var words = makeRuleWords(routineCats.CATS);
export var ruleSummary = words.ruleSummary;
export var ruleOrigin = words.ruleOrigin;
export var triggerShort = words.triggerShort;
export var timingShort = words.timingShort;

/** Another view was entered (k.nav.onEnter, quiet once the plugin is gone). */
export function onEnter(view, fn) { if (k) k.nav.onEnter(view, fn); }
