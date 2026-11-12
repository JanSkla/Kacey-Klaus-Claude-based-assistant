/**
 * night-and-morning — the night routine's clock and wiring (Kacey 1 night.js).
 *
 * sleep.js decides; this carries it out. It holds the one copy of the sleep
 * state (kv `night.sleep`, so a restart does not lose the night), feeds it
 * lightsd's events (the lights plugin's `lights.status` event, diffed by
 * lights.v1) and the owner's interactions (the core's `presence.interaction`
 * event), and re-evaluates everything from the stored instants on the
 * scheduler's 30 s tick. Polling rather than a setTimeout for "an hour from
 * now": a timer dies with the process, a tick cannot get wedged.
 *
 * The tick also starts the night run (dream.js) — on falling asleep, at the
 * fallback hour, as a catch-up after a missed night, or as the one automatic
 * retry of a failed run — and expires proposals whose event has passed.
 * docs/DREAM.md §7 and §10.
 *
 *   createNight({ store, dream, deps }) with deps:
 *     settings()    the night settings (NIGHT_DEFAULTS merged)
 *     screen        ctx.screen (core: off/wake/status/…), or null
 *     lights()      lights.v1 or null
 *     broadcast(frame)
 *     onWrite(section)   app_changed for tasks / proposals
 *     onTick(now) onInteraction(kind) morningState()   — the morning's hooks
 *     tickMs, stuckHours, log
 */

import { sleepStep, normalizeSleep, targetDate, fallbackDue, catchupDue } from './sleep.js';
import { expiredProposals, decisionsForModel } from './nightplan.js';

/** What the page may report as an interaction. A mouse move is not one. */
export const INTERACTION_KINDS = ['pointer', 'key', 'touch', 'wake', 'message'];

/* settings.night, key by key (Kacey 1 config.js NIGHT_DEFAULTS). */
export const NIGHT_DEFAULTS = {
  enabled: true,
  sleep_delay_min: 60,
  fallback_on: true,
  fallback: '04:00',
  morning_end: '09:00',
  screen_idle_min: 3,
  lid_check: true,
};

/* A failed run is retried automatically once, but not in a tight loop: a
   model outage at 01:00 is unlikely to be over 30 s later. */
const RETRY_AFTER_MS = 10 * 60000;
/* What happened each night, for the Brief view's timeline (§12), keyed by
   the target date the night plans; kept for three weeks. */
const LOG_DAYS = 21;

/**
 * A run's error as the timeline says it: "kalendář neodpověděl",
 * "timeout 30 s", "bez sítě", "model neodpověděl", "přerušený běh".
 */
export function humanError(err) {
  if (!err) return null;
  const e = String(err);
  if (e === 'stuck' || /přerušen/.test(e)) return 'přerušený běh';
  if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|ECONNRESET|fetch failed|network/i.test(e)) return 'bez sítě';
  const t = e.match(/(?:timeout|timed out|abort)[^0-9]*(\d+)\s*(ms|s)?/i);
  if (t) return 'timeout ' + (t[2] === 'ms' ? Math.round(Number(t[1]) / 1000) : t[1]) + ' s';
  if (/timeout|timed out|AbortError/i.test(e)) return 'timeout';
  if (/calendar|kalendář|klaus_memory|sqlite|database/i.test(e)) return 'kalendář neodpověděl';
  if (/API|model|overloaded|529|rate|JSON/i.test(e)) return 'model neodpověděl';
  return e.length > 60 ? e.slice(0, 57) + '…' : e;
}

export function runSummary(r) {
  if (!r) return null;
  const rep = r.report || {};
  const error = rep.error || rep.reasoning?.error || (rep.reset === 'stuck' ? 'přerušený běh' : null);
  // Every attempt for this date, oldest first; the last one is this row.
  const attempts = (rep.attempts_log || []).map((a) => ({ ...a, error_cs: humanError(a.error) }))
    .concat([{ trigger: r.trigger, started_at: r.started_at, finished_at: r.finished_at, status: r.status, error, error_cs: humanError(error) }]);
  return {
    logical_date: r.logical_date, status: r.status, trigger: r.trigger, attempts: r.attempts,
    started_at: r.started_at, finished_at: r.finished_at,
    tasks: (rep.rules?.created || []).length, proposals: rep.reasoning?.proposals || 0,
    reasoning: rep.reasoning?.status || null, brief: rep.brief?.status || null,
    // The calendar sync at the run's start: done / failed, and the open invitations.
    calendar_sync: rep.calendar_sync
      ? {
          status: rep.calendar_sync.status, invites: rep.calendar_sync.invites || 0,
          error_cs: rep.calendar_sync.error_cs || humanError(rep.calendar_sync.error),
        }
      : null,
    error, error_cs: humanError(error), attempt_list: attempts,
  };
}

export function createNight({ store, dream, kv, deps = {} }) {
  const log = deps.log || ((...a) => console.log('[night]', ...a));
  const tickMs = deps.tickMs || 30000;
  const settings = () => ({ ...NIGHT_DEFAULTS, ...((deps.settings && deps.settings()) || {}) });
  const screen = () => deps.screen || null;
  const lights = () => { try { return deps.lights ? deps.lights() : null; } catch { return null; } };
  const screenCall = (name, ...a) => { try { const s = screen(); return s && typeof s[name] === 'function' ? s[name](...a) : null; } catch (err) { log(`screen.${name}: ${err.message}`); return null; } };

  let sleep = null;
  let lightsdPrev = null;        // the previous lightsd status on the current connection
  let inFlight = null;           // { date, promise } while a run is going in this process
  let lastTickAt = 0;            // the previous tick: a long gap means the notebook slept
  let lastLid = null;
  let started = false;

  function describe(s) {
    if (s.state === 'winding_down') return `winding_down until ${new Date(s.until).toLocaleTimeString('cs-CZ')}`;
    return `${s.state}${s.reason ? ` (${s.reason})` : ''}`;
  }

  /* ---- the state machine, applied ---------------------------------------- */

  function logNight(date, patch) {
    const all = kv.get('night.log', {}) || {};
    all[date] = { ...(all[date] || {}), ...patch };
    const keys = Object.keys(all).sort();
    while (keys.length > LOG_DAYS) delete all[keys.shift()];
    kv.set('night.log', all);
  }

  function nightLog(date) { return (kv.get('night.log', {}) || {})[date] || {}; }

  function apply(event, now = new Date()) {
    if (!sleep) return sleep;
    const { state, effects } = sleepStep(sleep, event, now, settings());
    const changed = state !== sleep;       // sleepStep returns the same object for "no change"
    if (changed) {
      log(`${describe(sleep)} -> ${describe(state)} [${event.type}${event.kind ? ':' + event.kind : ''}]`);
      if (state.state === 'winding_down') logNight(targetDate(new Date(state.since)), { winding_at: state.since, asleep_at: null, cancelled_at: null });
      else if (state.state === 'asleep') logNight(targetDate(new Date(state.since)), { asleep_at: state.since });
      else if (sleep.state === 'winding_down' && state.reason === 'interaction') {
        // What broke the wind-down, for the timeline: "klepnutí v 23:20", "budicí slovo v …".
        logNight(targetDate(new Date(sleep.since)), { cancelled_at: state.since, cancelled_by: event.kind || null });
      }
      if (event.type === 'sunrise') logNight(targetDate(now), { sunrise_at: now.toISOString() });
      sleep = state;
      kv.set('night.sleep', sleep);
    }
    for (const effect of effects) {
      if (effect.type === 'screen_off') screenCall('off', event.type === 'back_to_sleep' ? 'back to sleep' : 'winding_down', { release: true });
      else if (effect.type === 'start_run') startRun(effect.trigger, effect.at ? new Date(effect.at) : now);
    }
    if (changed) push();
    return state;
  }

  /** Called on every status from lightsd (the lights plugin's `lights.status`): turn the difference into events. */
  function onLightsStatus(status, first) {
    const l = lights();
    if (!l || !sleep) return;
    const events = l.diff(first ? null : lightsdPrev, status, { now: new Date(), sleep });
    lightsdPrev = status;
    for (const ev of events) apply(ev);
  }

  /* ---- the run ------------------------------------------------------------- */

  /**
   * Start the night run for the day `at` plans (the noon rule, sleep.js). One
   * at a time in this process; the database claim in store.claimRun is what
   * makes it once per date across restarts and races.
   */
  function startRun(trigger, at = new Date(), { force = false, date } = {}) {
    if (trigger !== 'manual' && !settings().enabled) {
      log(`night run skipped (${trigger}): switched off in settings`);
      return null;
    }
    const target = date || targetDate(at);
    if (inFlight) {
      log(`night run for ${target} (${trigger}) not started: ${inFlight.date} is still running`);
      return inFlight.promise;
    }
    if (trigger !== 'manual' && !store.canAutoStart(target)) {
      log(`night run for ${target} already happened; not again (${trigger})`);
      return null;
    }
    const promise = dream.runNight({ date: target, trigger, force }, {
      onWrite: deps.onWrite,
      /* The learning loop (§13): the last ~30 decisions go into every reasoning
         pass, so what was rejected does not come back. */
      decisions: () => decisionsForModel(store.recentDecisions(30)),
    })
      .catch((err) => { log(`night run crashed: ${err.stack || err.message}`); return null; })
      .finally(() => { inFlight = null; push(); });
    inFlight = { date: target, promise };
    push();
    return promise;
  }

  /* ---- the tick ---------------------------------------------------------- */

  /* Ticks come every tickMs while the process runs. A gap of several means
     the machine was suspended (the lid, on a notebook): log it for the
     timeline ("Uspáno · víko zavřené") and catch the night run up now — it
     would otherwise wait for the next boot. */
  function noteGap(now) {
    const gap = lastTickAt ? now.getTime() - lastTickAt : 0;
    if (gap > 3 * tickMs) {
      const from = new Date(lastTickAt);
      logNight(targetDate(from), { suspended_at: from.toISOString(), resumed_at: now.toISOString(), suspend_lid: lastLid });
      log(`resumed after ${Math.round(gap / 60000)} min (suspended, lid ${lastLid || 'unknown'})`);
      catchUp(now);
    }
    lastTickAt = now.getTime();
    try { lastLid = screenCall('status')?.lid || null; } catch { lastLid = null; }
  }

  function tick() {
    if (!started) return;
    const now = new Date();
    try {
      noteGap(now);
      apply({ type: 'tick' }, now);

      const s = settings();
      const target = targetDate(now);
      if (fallbackDue(now, s, store.canAutoStart(target) ? null : target)) startRun('fallback', now);

      // The one automatic retry of a failed run, while the night is still on.
      const run = store.getRun(target);
      if (run && run.status === 'failed' && !inFlight && store.canAutoStart(target)
          && now.getTime() - new Date(run.finished_at || run.started_at).getTime() > RETRY_AFTER_MS
          && (sleep.state === 'asleep' || fallbackDue(now, s, null))) {
        log(`retrying the failed night run for ${target}`);
        startRun(run.trigger, now);
      }

      const expired = expiredProposals(store.listProposals({ status: 'pending', limit: 200 }), now);
      if (expired.length) {
        store.markExpired(expired.map((p) => p.proposal_id), now);
        log(`${expired.length} proposal(s) expired: their event has passed`);
        if (deps.onWrite) deps.onWrite('proposals');
        push();
      }

      /* Cementing finished routine days is the routine plugin's own job. */
      if (deps.onTick) deps.onTick(now);
    } catch (err) {
      // One bad tick must not stop the next one.
      log(`tick failed: ${err.stack || err.message}`);
    }
  }

  /* A missed night, caught up at boot — only while its morning is still ahead. */
  function catchUp(now = new Date()) {
    const target = targetDate(now);
    const peak = (lights()?.lastSeen() || {}).morning_peak_at;
    if (!catchupDue(now, { peak, fallback: settings().fallback })) return;
    if (!store.canAutoStart(target)) return;
    log(`catching up the night run for ${target}`);
    startRun('catchup', now);
  }

  /* ---- the outside world ------------------------------------------------- */

  /**
   * The owner did something: a tap, a key, the wake word, a message (the
   * core's presence.interaction event). Lighting the panel is the core's
   * (server.js wakes the screen before the event); this moves the sleep state.
   */
  function noteInteraction(kind) {
    if (!sleep || !INTERACTION_KINDS.includes(kind)) return;
    apply({ type: 'interaction', kind });
    if (deps.onInteraction) deps.onInteraction(kind);
  }

  /** "Zpět spát" in the night view (5c), or 20 s of quiet there: the night goes on, the screen goes dark. */
  function backToSleep() {
    if (!sleep || !sleep.night_wake) return sleep;
    return apply({ type: 'back_to_sleep' });
  }

  /** Everything the readout and the `night_state` frame show. */
  function nightState() {
    const now = new Date();
    const s = settings();
    const last = store.recentRuns(1)[0] || null;
    let morning;
    try { morning = deps.morningState ? deps.morningState() : undefined; } catch (err) { log(`morning state: ${err.message}`); }
    return {
      sleep,
      screen: screenCall('status') || { state: 'unknown', available: false },
      lightsd: lights() ? lights().status() : { mode: 'down' },
      run: {
        last: runSummary(last),
        running: inFlight ? inFlight.date : null,
        next: { logical_date: targetDate(now), fallback: s.fallback },
      },
      pending_proposals: store.listProposals({ status: 'pending', limit: 200 }).length,
      ...(morning !== undefined ? { morning } : {}),
      enabled: s.enabled,
    };
  }

  function push() {
    if (!deps.broadcast) return;
    try { deps.broadcast({ type: 'night_state', ...nightState() }); } catch (err) { log(`broadcast failed: ${err.message}`); }
  }

  /** Start: the stored sleep state, stuck runs reset, one tick and the catch-up. */
  function start() {
    sleep = normalizeSleep(kv.get('night.sleep', null), new Date());
    started = true;
    log(`starting: ${describe(sleep)}; lightsd via the lights plugin`);
    const reset = store.resetStuckRuns(deps.stuckHours || 3);
    if (reset.length) log(`reset stuck run(s): ${reset.join(', ')}`);
    tick();
    catchUp();
  }

  function stop() { started = false; }

  return {
    start, stop, tick, startRun, onLightsStatus, noteInteraction, backToSleep, nightState, push, nightLog,
    settings, running: () => (inFlight ? inFlight.date : null), sleepState: () => sleep,
  };
}
