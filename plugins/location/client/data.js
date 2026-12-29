/* location — what the page knows: the state, the places, the reminders and the
   phones, read from /p/location/ and kept until the server says they changed.
   Everything on the screen is drawn from here, so nothing asks twice. */

export function createData(k) {
  const d = { state: null, places: [], reminders: [], devices: [], loaded: false, failed: false };
  const subs = new Set();
  const changes = new Set();       // location.v1 onChange: without the reports that changed nothing but the time
  let queue = Promise.resolve(), waiting = null, seenTimer = 0;

  const emit = (set) => [...set].forEach((fn) => { try { fn(); } catch (e) { console.error('[plugin location] listener', e); } });
  const gist = () => JSON.stringify({ ...d.state, seen_at: null, last: null });

  /** The parsed answer; a refusal and a dead connection both throw with words to show. */
  d.call = async (path, method = 'GET', body = undefined) => {
    let r;
    try { r = await k.api.json(path, { method, body, cache: 'no-store' }); } catch { throw new Error('Kacey teď neodpovídá. Zkus to za chvíli.'); }
    if (!r || r.ok === false) throw new Error((r && r.error) || 'nepovedlo se');
    return r;
  };

  async function read(all) {
    const was = gist();
    try {
      const [st, pl, rm, dv] = await Promise.all([d.call('state'), ...(all ? [d.call('places'), d.call('reminders'), d.call('devices')] : [])]);
      const { ok, ...state } = st;
      d.state = state;
      if (all) { d.places = pl.places; d.reminders = rm.reminders; d.devices = dv.devices; d.loaded = true; }
      d.failed = false;
    } catch (e) {
      d.failed = true;
      if (all && !d.loaded) k.log(e.message);
    }
    if (!k.alive()) return;
    emit(subs);
    if (all || gist() !== was) emit(changes);
  }

  /** One read at a time; what comes while one runs is served by a single next one. */
  d.load = (all = true) => {
    if (waiting) { waiting.all = waiting.all || all; return waiting.done; }
    const w = waiting = { all };
    w.done = queue = queue.then(() => { waiting = null; return read(w.all || !d.loaded); });
    return w.done;
  };
  /** The phone has reported: only the state can be newer. Several reports in a row are one read. */
  d.seen = () => { clearTimeout(seenTimer); seenTimer = setTimeout(() => d.load(false), 400); };
  d.on = (fn) => { subs.add(fn); return () => subs.delete(fn); };
  d.onChange = (fn) => { changes.add(fn); return () => changes.delete(fn); };
  d.place = (id) => d.places.find((p) => p.place_id === id) || null;
  /** A write, then everything read again before the promise ends. */
  d.write = async (path, method, body) => { const r = await d.call(path, method, body); await d.load(); return r; };
  d.track = async (on) => {
    const r = await k.api.json(`/api/plugins/${encodeURIComponent(k.id)}/settings`, { method: 'PUT', body: { values: { enabled: on } } }).catch(() => null);
    if (!r || !r.ok) throw new Error('Nastavení se neuložilo.');
    await d.load();
  };
  k.onDispose(() => { clearTimeout(seenTimer); subs.clear(); changes.clear(); });
  return d;
}
