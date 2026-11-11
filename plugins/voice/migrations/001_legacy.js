/* Kacey 1 -> Kacey 2: out of klaus.db (read-only handle), kacey_kv —
     'settings'  { ttsVolume, ttsVolumeBy, ttsVolumeAt }  -> kv 'volume' { percent, by, at }
     'stt.model' (the owner's Přepis řeči model)          -> kv 'stt.model'
     'stt.last'  (the last sentence's model and time)      -> kv 'stt.last'
   Only what this plugin has not got yet (idempotent). The wake word's
   templates were never on the server: they stay in each browser's
   localStorage (kacey.wake.voice.v2), as do kacey.wake / kacey.wake.mode /
   kacey.voice. */

const MODELS = ['small', 'parakeet', 'large-v3', 'turbo'];

function clamp(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n / 5) * 5));
}

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_kv'`).get();
  if (!has) return;
  const read = (key) => {
    const row = legacy.prepare('SELECT value FROM kacey_kv WHERE key = ?').get(key);
    if (!row) return undefined;
    try { return JSON.parse(row.value); } catch { return undefined; }
  };

  if (ctx.kv.get('volume', null) == null) {
    const s = read('settings');
    const percent = s && typeof s === 'object' ? clamp(s.ttsVolume) : null;
    if (percent != null) {
      ctx.kv.set('volume', {
        percent,
        by: s.ttsVolumeBy === 'kacey' ? 'kacey' : s.ttsVolumeBy === 'owner' ? 'owner' : null,
        at: typeof s.ttsVolumeAt === 'string' ? s.ttsVolumeAt : null,
      });
    }
  }

  if (ctx.kv.get('stt.model', null) == null) {
    const m = read('stt.model');
    if (MODELS.includes(m)) ctx.kv.set('stt.model', m);
  }

  if (ctx.kv.get('stt.last', null) == null) {
    const l = read('stt.last');
    if (l && typeof l === 'object' && Number.isFinite(l.seconds)) ctx.kv.set('stt.last', l);
  }
}
