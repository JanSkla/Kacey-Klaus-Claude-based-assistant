/**
 * Kacey 2 — the core TTS service adapter (ctx.tts, capability audio.speak)
 * and POST /api/tts (the browser's XTTS engine, public/js/voice/tts.js).
 *
 * One sentence through the local XTTS server (voicelab/xtts_server.py, XTTS_URL,
 * :8790 on kaceybody's GPU) as a WAV buffer. Shared by the chat's voice and the
 * plugins (the night run renders the morning brief's lines ahead of time: on
 * kaceybody XTTS is slower than real time, a finished file is not). Moved from
 * Kacey 1 server.js unchanged.
 *
 * createTts({ url, voices, defaultVoice, dots, log, fetch? })
 *   -> { synthesize(text, voice?) -> { audio, ms }, voices(), defaultVoice, router() }
 */

import express from 'express';

/**
 * Normalise text for XTTS.
 *
 * A full stop makes XTTS produce a hard terminal drop — clipped, and it often
 * swallows the last syllable. A comma gives a softer boundary, which measurably
 * cleans up the delivery (found by ear in the Voice Lab, 2026-08-17).
 *
 * This runs at the synthesis boundary, NOT before it: the frontend splits the
 * reply into sentences on '.', so rewriting dots earlier would leave it with no
 * boundaries to split on and Kacey would speak the whole reply as one breath.
 *
 * `dots` 'comma' (default, config.js TTS_DOTS / KACEY_TTS_DOTS) rewrites;
 * anything else ('keep') sends the text through untouched.
 */
export function ttsText(input, dots = 'comma') {
  let s = String(input ?? '');
  if (dots !== 'comma') return s.trim();

  // "..." would become ",,," — make it a real ellipsis first.
  s = s.replace(/\.{2,}/g, '…');
  s = s.replace(/\./g, ',');
  // Czech writes decimals with a comma anyway, so "3.14" -> "3,14" is a bonus.
  s = s.replace(/\s+,/g, ',');        // stray " ," from an odd split
  s = s.replace(/,{2,}/g, ',');       // ",," reads as a stumble
  // A question or exclamation mark already carries the boundary; a comma glued to
  // either side ("Ano!, Hned,") reads as a stumble. The stronger mark wins.
  s = s.replace(/,(\s*[!?])/g, '$1');
  s = s.replace(/([!?])\s*,/g, '$1');
  return s.trim();
}

export function createTts({ url, voices = [], defaultVoice = '', dots = 'comma', log = () => {}, fetch: doFetch = (...a) => fetch(...a) } = {}) {
  async function synthesize(text, voice = defaultVoice) {
    const spoken = ttsText(text, dots);
    if (!spoken) throw new Error('nothing to speak');
    const started = Date.now();
    const upstream = await doFetch(`${url}/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: spoken, speaker: voice, language: 'cs' }),
      // Synthesis of a sentence can take tens of seconds on a small GPU or a CPU.
      signal: AbortSignal.timeout(120000),
    });
    if (!upstream.ok) throw new Error(`XTTS ${upstream.status}`);
    const audio = Buffer.from(await upstream.arrayBuffer());
    const ms = Date.now() - started;
    log(`tts ${voice}: ${JSON.stringify(spoken)} -> ${audio.length} B in ${ms} ms`);
    return { audio, ms };
  }

  /** POST /api/tts { text, voice } -> audio/wav (X-Tts-Ms). */
  function router() {
    const r = express.Router();
    r.post('/api/tts', express.json({ limit: '64kb' }), async (req, res) => {
      const { text, voice } = req.body || {};
      if (!text || !voice) return res.status(400).json({ error: 'text and voice are required' });
      if (!voices.some((v) => v.id === voice)) return res.status(400).json({ error: `unknown voice "${voice}"` });
      if (!ttsText(text, dots)) return res.status(400).json({ error: 'nothing to speak' });
      try {
        const { audio, ms } = await synthesize(text, voice);
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('X-Tts-Ms', String(ms));
        res.end(audio);
      } catch (err) {
        log(`tts failed (${voice}): ${err.message}`);
        res.status(502).json({ error: `Hlasový server neodpovídá (${err.message})` });
      }
    });
    return r;
  }

  return { synthesize, voices: () => voices, defaultVoice, router };
}
