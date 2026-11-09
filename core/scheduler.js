/**
 * Kacey 2 — the scheduler (SKELETON-API.md §4.11).
 *
 * One core tick every 30 s: emits 'clock.tick' { now } (local, not forwarded
 * to browsers), lets the clock check the logical day ('clock.day'), runs the
 * daily('HH:MM') jobs that came due and every onTick handler.
 * every(ms) jobs have their own interval timers. All timers are unref()'d.
 *
 * Paused jobs (a candidate's) are registered and listed but only run through
 * runJob(owner, name) ("spustit teď").
 *
 * daily() fires once per calendar day when local time reaches HH:MM. It does
 * not fire retroactively for a time already passed when it was registered,
 * and the last-fired day is kept in memory only (a restart at 02:01 does not
 * re-run a 02:00 job).
 */

const pad = (n) => String(n).padStart(2, '0');
const calDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmmOf = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function createScheduler({ bus = null, clock = null, tickMs = 30000, now = () => new Date(), log = console.log } = {}) {
  const jobs = new Set();
  const tickFns = new Set();
  let timer = null;

  function run(job, at) {
    try {
      const r = job.fn(at);
      if (r && typeof r.then === 'function') r.catch((e) => log(`[${job.owner}] job ${job.name} failed:`, e?.message || e));
    } catch (e) {
      log(`[${job.owner}] job ${job.name} failed:`, e?.message || e);
    }
  }

  function every(ms, fn, name = 'every', { owner = 'core', paused = false } = {}) {
    if (!(ms > 0) || typeof fn !== 'function') throw new TypeError('every(ms, fn): ms > 0 and a function');
    const job = { kind: 'every', ms, fn, name: String(name), owner, paused };
    job.timer = setInterval(() => { if (!job.paused) run(job, now()); }, Math.max(10, ms));
    job.timer.unref?.();
    jobs.add(job);
    return () => { clearInterval(job.timer); jobs.delete(job); };
  }

  function daily(hhmm, fn, name = 'daily', { owner = 'core', paused = false } = {}) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm));
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59 || typeof fn !== 'function') throw new TypeError(`daily('HH:MM', fn): neplatný čas ${hhmm}`);
    const at = `${pad(Number(m[1]))}:${m[2]}`;
    const n = now();
    const job = { kind: 'daily', at, fn, name: String(name), owner, paused, lastDay: hhmmOf(n) >= at ? calDay(n) : null };
    jobs.add(job);
    return () => { jobs.delete(job); };
  }

  function onTick(fn, { owner = 'core' } = {}) {
    const entry = { fn, owner, name: 'tick' };
    tickFns.add(entry);
    return () => { tickFns.delete(entry); };
  }

  /** One tick. Exposed for tests and for a manual "tick now". */
  function tick(at = now()) {
    bus?.emit('clock.tick', { now: at.toISOString() }, { local: true });
    clock?.check(at);
    const today = calDay(at), hm = hhmmOf(at);
    for (const job of [...jobs]) {
      if (job.kind !== 'daily' || job.paused) continue;
      if (hm >= job.at && job.lastDay !== today) { job.lastDay = today; run(job, at); }
    }
    for (const t of [...tickFns]) run(t, at);
  }

  function start() {
    if (timer) return;
    clock?.check(now());
    timer = setInterval(() => tick(), tickMs);
    timer.unref?.();
  }
  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  /** Run a named job of an owner once, now (also when paused). */
  function runJob(owner, name) {
    const job = [...jobs].find((j) => j.owner === owner && j.name === name);
    if (!job) return false;
    run(job, now());
    return true;
  }

  const list = (owner) => [...jobs].filter((j) => !owner || j.owner === owner)
    .map((j) => ({ owner: j.owner, name: j.name, kind: j.kind, ms: j.ms ?? null, at: j.at ?? null, paused: j.paused }));

  return { every, daily, onTick, tick, start, stop, runJob, list, get running() { return !!timer; } };
}
