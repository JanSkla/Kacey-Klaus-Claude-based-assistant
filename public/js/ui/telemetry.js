/* =========================================================================
   The telemetry rails.

   Every field is real application state. Nothing here is simulated: a HUD
   full of invented gauges would make the genuine readings untrustworthy,
   which is the opposite of what an instrument panel is for.

   Callers do not touch the counters — they report events (a turn was sent, a
   tool ran, synthesis took this long) and the rails redraw themselves. That
   way the HUD cannot show a number nothing in the app actually believes.
   ========================================================================= */

import { state } from '../core/state.js';
import { $ } from '../core/dom.js';
import { orbState } from './orb.js';

var tm = {
  state: $('tmState'), model: $('tmModel'), mcp: $('tmMcp'), session: $('tmSession'),
  turns: $('tmTurns'), tool: $('tmTool'), toolCount: $('tmToolCount'),
  voice: $('tmVoice'), lang: $('tmLang'), tts: $('tmTts'), synth: $('tmSynth'),
};

/* The header shows three of these values as well. Mirrored from here rather
   than recomputed anywhere else: two places deriving "is MCP connected" is two
   places that can disagree. */
var head = { model: $('topModel'), mcp: $('topMcp'), turns: $('topTurns') };

/* The orb's states as words; the same ones as the header's. */
var STATE_WORDS = { idle: 'připojeno', listening: 'poslouchám', thinking: 'přemýšlím', speaking: 'mluvím', offline: 'offline', error: 'chyba' };
var LANG_WORDS = { 'cs-CZ': 'čeština', 'en-US': 'angličtina' };

var telemetry = { turns: 0, toolCalls: 0, lastTool: '—', lastSynthMs: null, mcp: '—' };

function setTm(el, value, flag) {
  if (!el) return;
  el.textContent = value;
  if (flag === 'warn') el.setAttribute('data-warn', '1');
  else el.removeAttribute('data-warn');
  if (flag === 'bad') el.setAttribute('data-bad', '1');
  else el.removeAttribute('data-bad');
  if (flag === 'ok') el.setAttribute('data-ok', '1');
  else el.removeAttribute('data-ok');
}

/* Subscribed to the orb in app.js, and called directly by the reporters below. */
export function updateTelemetry() {
  var orb = orbState();
  setTm(tm.state, STATE_WORDS[orb] || orb,
    orb === 'offline' || orb === 'error' ? 'bad' : null);
  setTm(tm.mcp, telemetry.mcp === 'none' ? 'nepřipojeno' : telemetry.mcp, telemetry.mcp !== 'none' && telemetry.mcp !== '—' ? 'ok' : 'warn');
  setTm(tm.session, state.sessionId ? state.sessionId.slice(0, 8) : '—');
  setTm(tm.turns, String(telemetry.turns));
  setTm(tm.tool, telemetry.lastTool);
  setTm(tm.toolCount, String(telemetry.toolCalls));
  setTm(tm.voice, state.voice === 'browser' ? 'prohlížeč' : state.voice);
  setTm(tm.lang, LANG_WORDS[state.lang] || state.lang);
  setTm(tm.tts, String(state.ttsPending), state.ttsPending > 0 ? 'warn' : null);
  setTm(tm.synth, telemetry.lastSynthMs === null ? '—' : telemetry.lastSynthMs + ' ms');

  if (head.mcp) {
    head.mcp.textContent = telemetry.mcp;
    head.mcp.className = telemetry.mcp !== 'none' && telemetry.mcp !== '—' ? 'is-ok' : 'is-bad';
  }
  if (head.turns) head.turns.textContent = String(telemetry.turns);
}

/* ---- reporters -------------------------------------------------------- */

/* The model name is the one rail that is not derived from state — it arrives
   once in the `ready` frame and then never changes. */
export function setModel(name) {
  setTm(tm.model, name);
  // The header is short on room: "opus-5-5", the readout keeps the full id.
  if (head.model) head.model.textContent = String(name).replace(/^claude-/, '');
  paintStatsTitle();
}

/** The whole stats line as a tooltip, since a narrow header drops items. */
function paintStatsTitle() {
  var stats = document.querySelector('.top__stats');
  var ver = document.getElementById('topVersion');
  if (stats) stats.title = 'KC ' + (ver ? ver.textContent : '—') + ' · model ' + (tm.model ? tm.model.textContent : '—') + ' · mcp ' + telemetry.mcp;
}

/* The MCP servers by name ("klaus-memory"), or "none". */
export function setMcp(list) {
  telemetry.mcp = (Array.isArray(list) && list.length) ? list.join(', ') : 'none';
  updateTelemetry();
  paintStatsTitle();
}

export function noteTurn() {
  telemetry.turns++;
  updateTelemetry();
}

export function noteTool(name) {
  telemetry.toolCalls++;
  telemetry.lastTool = String(name || '—');
  updateTelemetry();
}

/* Real server-measured synthesis time, straight onto the rail. */
export function noteSynthMs(ms) {
  telemetry.lastSynthMs = Number(ms);
  updateTelemetry();
}
