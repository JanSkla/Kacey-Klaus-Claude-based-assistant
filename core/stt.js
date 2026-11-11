/**
 * Kacey 2 — the core STT service adapter (ctx.stt, capability audio.mic).
 *
 * A thin, stateless door to the speech-to-text sidecar (voicelab/stt_server.py,
 * STT_URL, :8791 on kaceybody): health() and transcribe(). The owner's model
 * choice, the switch, the reconciliation, the "last sentence" readout and the
 * preview's pretend switch are the voice plugin's (plugins/voice/server/stt.js,
 * which talks to the same sidecar through ctx.hostServices.url('stt')).
 *
 * createSttAdapter({ url, fetch? }) -> { health(), transcribe(audio, { lang, type, partial }) }
 */

export function createSttAdapter({ url, fetch: doFetch = (...a) => fetch(...a) } = {}) {
  async function call(pathname, init = {}, timeout = 10000) {
    const r = await doFetch(`${url}${pathname}`, { ...init, signal: AbortSignal.timeout(timeout) });
    let body = {};
    try { body = await r.json(); } catch { /* not JSON: the status says enough */ }
    return { status: r.status, ok: r.ok, body };
  }
  return {
    /** The sidecar's own report: { ok, loading, model, error } or { ok: false, unreachable: true }. */
    async health() {
      try { return (await call('/health')).body || {}; } catch { return { ok: false, unreachable: true }; }
    },
    /** One utterance (WAV) to text. Throws (code 'loading' | 'unreachable') like the plugin's. */
    async transcribe(audio, { lang = 'cs', type = 'audio/wav', partial = false } = {}) {
      if (!audio || !audio.length) throw Object.assign(new Error('žádný zvuk'), { status: 400 });
      const code = /^[a-z]{2}(-[A-Z]{2})?$/.test(String(lang)) ? String(lang) : 'cs';
      let r;
      try {
        r = await call(`/transcribe?lang=${encodeURIComponent(code)}${partial ? '&partial=1' : ''}`,
          { method: 'POST', headers: { 'Content-Type': type }, body: audio }, partial ? 15000 : 60000);
      } catch (err) {
        throw Object.assign(new Error(`Přepis řeči neodpovídá (${err.message})`), { status: 502, code: 'unreachable' });
      }
      if (r.status === 503) throw Object.assign(new Error('Přepis řeči načítá model'), { status: 503, code: 'loading' });
      if (!r.ok) throw Object.assign(new Error(`Přepis řeči selhal (${r.body.error || r.status})`), { status: 502 });
      return r.body;
    },
  };
}
