/**
 * music — the ducker (copied from Kacey 1 voicebridge.js createDucker, KC 1.0.23).
 *
 * Music down to `level` % while Kacey listens, and back afterwards.
 *
 * It lives in Kacey rather than in nowplayingd because this is where "she
 * started listening" is known; nowplayingd only gets `POST /api/volume`.
 *
 * The music stays down through her answer too (`speaking`): turning it up
 * between the question and the reply, only to have her talk over it, is worse
 * than leaving it low. It comes back `holdMs` after both have ended. If
 * someone changed the volume by hand meanwhile, that is left alone.
 *
 * Kacey 2 additions (music.v1): `level` may be a function (the duckPercent
 * setting, read at each duck), and other plugins can hold the music down by
 * name — duck(reason) / unduck(reason). A held reason counts as "listening":
 * its start ducks, and the restore waits for it like for the answer.
 */
export function createDucker({ url, level = 20, holdMs = 8000, fetchImpl = fetch, log = () => {},
  setTimer = setTimeout, clearTimer = clearTimeout, onChange = () => {} } = {}) {
  let saved = null;                 // the volume before we ducked, or null
  let listening = false;
  let speaking = false;
  const holders = new Set();        // duck(reason) from other plugins
  let timer = null;
  let chain = Promise.resolve();    // one volume change at a time
  const levelNow = () => {
    const n = Number(typeof level === 'function' ? level() : level);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 20;
  };
  const urlNow = () => (typeof url === 'function' ? url() : url);
  let duckedAt = null;              // the level we set when we ducked

  const call = async (path, body) => {
    const res = await fetchImpl(`${urlNow()}${path}`, body === undefined ? { signal: AbortSignal.timeout(4000) } : {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error(`nowplayingd ${path} ${res.status}`);
    return res.json();
  };

  async function duck() {
    if (saved !== null) return;
    const lvl = levelNow();
    const now = await call('/api/now');
    if (!now?.playing || typeof now.volume_percent !== 'number' || now.volume_percent <= lvl) return;
    await call('/api/volume', { percent: lvl });
    saved = now.volume_percent;
    duckedAt = lvl;
    log(`music ducked ${saved}% → ${lvl}%`);
    try { onChange(true); } catch { /* a listener must not stop the music coming back */ }
  }

  async function restore() {
    if (saved === null) return;
    const back = saved;
    const lvl = duckedAt ?? levelNow();
    saved = null;
    duckedAt = null;
    try { onChange(false); } catch { /* ignore */ }
    const now = await call('/api/now');
    if (now?.volume_percent !== lvl) return;       // someone set it by hand
    await call('/api/volume', { percent: back });
    log(`music back to ${back}%`);
  }

  const queue = (fn) => {
    chain = chain.then(fn).catch((err) => log(`ducking: ${err.message}`));
    return chain;
  };

  const down = () => listening || holders.size > 0;

  const api = {
    update(next) {
      const wasDown = down();
      if (typeof next.listening === 'boolean') listening = next.listening;
      if (typeof next.speaking === 'boolean') speaking = next.speaking;
      if (down() || speaking) {
        if (timer) { clearTimer(timer); timer = null; }
        if (down() && !wasDown) return queue(duck);
        return chain;
      }
      if (!timer) {
        timer = setTimer(() => { timer = null; queue(restore); }, holdMs);
      }
      return chain;
    },
    /** Hold the music down for `reason` (another plugin): ducks at once. */
    duck(reason = 'service') {
      const wasDown = down();
      holders.add(String(reason));
      if (timer) { clearTimer(timer); timer = null; }
      if (!wasDown) return queue(duck);
      return chain;
    },
    /** Release `reason`; the music comes back holdMs after the last holder (and the voice) let go. */
    unduck(reason = 'service') {
      holders.delete(String(reason));
      return api.update({});
    },
    /** Plugin stop: no more timers, and the music comes back now if we had it down. */
    dispose() {
      if (timer) { clearTimer(timer); timer = null; }
      holders.clear();
      listening = false;
      speaking = false;
      return queue(restore);
    },
    get ducked() { return saved !== null; },
    get holders() { return [...holders]; },
  };
  return api;
}
