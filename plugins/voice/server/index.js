/* =========================================================================
   voice — server entry (Kacey 1: server.js /api/voices, /api/voice/volume,
   /api/stt, /api/stt/health, /api/stt/model and the stt.onEvent broadcast;
   stt.js; appstate.js voiceVolume / setVoiceVolume (settings.ttsVolume*);
   app-tools.js app_stt + app_voice_volume).

   - GET /api/voices                the XTTS speakers + whether XTTS is up
   - GET/PUT /api/voice/volume      Hlasitost Kacey (frozen path), kv `volume`
   - POST /api/stt[?partial=1&lang] one utterance -> text (raw WAV body)
   - GET /api/stt/health            Přepis řeči state
   - POST /api/stt/model            switch the model (Whisper small / large v3 /
                                    turbo, Parakeet)
   - frames `stt` (a switch, every page follows) and `voice_volume`
   - tools app_stt, app_voice_volume (same names, schemas and answers)
   - service voice.v1 (README.md)

   Core keeps TTS (/api/tts, synthesize, the XTTS adapter) and the voice
   bridge (/api/voice, /api/voice/events, /api/wake, /api/voice/stop).
   ========================================================================= */

import express from 'express';
import { z } from 'zod';

import * as stt from './stt.js';
import { vv } from './corelib.js';

const { DEFAULT_VOLUME, VOICE_STEP, clampVolume, stepVolume, validVolume } = vv;

function ok(text) { return { content: [{ type: 'text', text }] }; }
function fail(text) { return { content: [{ type: 'text', text }], isError: true }; }

/** Kacey 1 config.js VOICES / DEFAULT_VOICE, unless the core gives its own list. */
function voiceList(ctx) {
  try {
    const v = ctx.tts && typeof ctx.tts.voices === 'function' ? ctx.tts.voices() : null;
    if (Array.isArray(v) && v.length) return v;
  } catch { /* no TTS service: the browser voice only */ }
  return [];
}

export async function start(ctx) {
  /* ---- Hlasitost Kacey ------------------------------------------------- */
  const readVolume = () => {
    const v = ctx.kv.get('volume', null) || {};
    return { percent: clampVolume(v.percent, DEFAULT_VOLUME), by: v.by || null, at: v.at || null };
  };
  /** Set by 'owner' (the slider) or 'kacey' (app_voice_volume). Throws on junk. */
  const writeVolume = (percent, { by = 'owner' } = {}) => {
    if (!validVolume(percent)) throw new Error('Hlasitost musí být číslo 0–100.');
    ctx.kv.set('volume', {
      percent: clampVolume(percent),
      by: by === 'kacey' ? 'kacey' : 'owner',
      at: new Date().toISOString(),
    });
    return readVolume();
  };

  /* ---- Přepis řeči -------------------------------------------------------- */
  stt.configure({
    url: ctx.hostServices.url('stt') || ctx.config.STT_URL || 'http://127.0.0.1:8791',
    /* A preview or a self-build candidate shares the live sidecar: it only pretends to switch. */
    preview: !!ctx.config.PREVIEW || ctx.dryRun('external'),
    kv: { get: (k, f) => ctx.kv.get(k, f), set: (k, v) => ctx.kv.set(k, v) },
  });
  stt.onEvent((ev) => {
    ctx.log(`stt: switching to ${ev.choice} (${ev.by})${ev.preview ? ' — pretended, preview' : ''}`);
    ctx.frames.broadcast({ type: 'stt', ...ev });
  });
  ctx.onStop(() => stt.onEvent(null));

  ctx.services.provide('voice.v1', {
    /** () -> { percent, by, at } — how loud Kacey speaks (0–100) */
    volume: () => readVolume(),
    /** (percent, { by: 'owner' | 'kacey' }) -> { percent, by, at }; every page follows */
    setVolume: (percent, opts) => {
      const out = writeVolume(percent, opts);
      ctx.frames.broadcast({ type: 'voice_volume', ...out });
      return out;
    },
    /** () -> Promise<{ ok, loading, model, choice, error, unreachable, last, preview? }> */
    sttHealth: () => stt.health(),
    /** () -> 'small' | 'parakeet' | 'large-v3' | 'turbo' — the owner's model */
    sttChoice: () => stt.choice(),
    /** (buffer, { lang, type, partial }) -> Promise<{ text, model, seconds, audio_seconds, ... }> */
    transcribe: (audio, opts) => stt.transcribe(audio, opts),
  });

  /* ---- routes (legacy root paths, SKELETON-API §4.9) ------------------- */
  const r = ctx.routes;

  r.get('/api/voices', async (_req, res) => {
    let available = false;
    const xtts = ctx.hostServices.url('xtts');
    if (xtts) {
      try {
        const resp = await fetch(`${xtts}/health`, { signal: AbortSignal.timeout(3000) });
        available = resp.ok && (await resp.json()).ok === true;
      } catch {
        available = false;                       // XTTS not running — browser voice only
      }
    }
    const voices = voiceList(ctx);
    const def = (voices.find((v) => v.preferred) || voices[0] || {}).id || null;
    res.json({ voices, defaultVoice: ctx.config.DEFAULT_VOICE || def, xtts: available });
  });

  /* Its own door rather than the settings section, so a stale page saving
     settings cannot put an old volume back; every page follows through a
     `voice_volume` frame. */
  r.get('/api/voice/volume', (_req, res) => res.json(readVolume()));
  r.put('/api/voice/volume', express.json(), (req, res) => {
    try {
      const out = writeVolume(req.body?.percent, { by: 'owner' });
      ctx.frames.broadcast({ type: 'voice_volume', ...out });
      res.json({ ok: true, ...out });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  r.get('/api/stt/health', async (_req, res) => {
    res.json(await stt.health());
  });

  r.post('/api/stt/model', express.json(), async (req, res) => {
    try {
      const out = await stt.setModel(req.body?.model, { by: 'user', origin: String(req.body?.origin || '').slice(0, 40) });
      res.status(202).json(out);
    } catch (err) {
      ctx.log(`stt switch failed: ${err.message}`);
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  /* Speech-to-text, for a browser without Web Speech recognition (the kiosk's
     Epiphany) and for dictation whenever Whisper is ready: one utterance as
     WAV, transcribed on this machine — the audio never leaves it. */
  r.post('/api/stt', express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '12mb' }), async (req, res) => {
    try {
      const partial = req.query.partial === '1';
      const out = await stt.transcribe(req.body, { lang: req.query.lang, type: req.get('content-type') || 'audio/wav', partial });
      // The words so far, every second or so while the owner speaks: not worth a line each.
      if (!partial) ctx.log(`stt: ${out.model || ''} ${out.audio_seconds}s -> ${JSON.stringify(out.text).slice(0, 80)} in ${out.seconds} s`);
      res.json(out);
    } catch (err) {
      // Loading the other model: the page says so and tries the browser's engine.
      if (err.code === 'loading') return res.status(503).json({ error: err.message, loading: true });
      if (err.code === 'partial') return res.status(409).json({ error: err.message, partial: false });
      ctx.log(`stt failed: ${err.message}`);
      res.status(err.status || 502).json({ error: err.message });
    }
  });

  /* ---- tools ------------------------------------------------------------ */

  /* Přepis řeči: which model writes the owner's dictation down. A switch
     takes about a minute; the pages hear it as an `stt` frame. */
  ctx.tools.define({
    name: 'app_stt',
    description:
      'Přepis pánova diktování — Whisper small (asi 5 s na větu, méně přesný; výchozí), Parakeet (pod sekundu na krátkou ' +
      'větu a přesnější než small, ale jazyk si určuje sám — občas větu napíše slovensky nebo polsky), Whisper large v3 ' +
      '(nejpřesnější) nebo turbo (skoro stejně přesný) — oba velké tady trvají asi půl minuty na větu. Běží na tomhle počítači. status = co teď běží a jak rychle, switch = přepni model ' +
      '(načtení trvá asi minutu, do té doby přepisuje prohlížeč). Jen když o to pán řekne nebo si stěžuje na mikrofon.',
    schema: {
      action: z.enum(['status', 'switch']),
      model: z.enum(stt.MODELS).optional().describe('switch: "small", "parakeet", "large-v3" nebo "turbo".'),
    },
    handler: async ({ action, model }) => {
      try {
        const h = await stt.health();
        if (action === 'status') return ok(stt.describe(h));
        if (!model) return fail('Na který model? (model: "small", "parakeet", "large-v3" nebo "turbo")');
        if (h.unreachable) return fail('Přepis řeči na kaceybody neběží, přepnout teď nejde — pán ho spustí: systemctl --user restart stt.');
        if (h.loading && h.choice === model) return ok(`${stt.label(model)} se právě načítá — do minuty bude.`);
        if (h.ok && h.model === model && h.choice === model && !h.error) {
          return ok(`Přepis už běží na ${stt.label(model)} — nic jsem neměnila.`);
        }
        await stt.setModel(model, { by: 'kacey' });
        return ok(`Přepínám přepis řeči na ${stt.label(model)} — načtení trvá asi minutu, do té doby přepisuje prohlížeč. ` +
          'Pánovi se to ukáže v Controlleru (Hlas → Přepis řeči).');
      } catch (err) { return fail(err.message); }
    },
  });

  /* Hlasitost Kacey: how loud her own voice is on the owner's devices,
     0–100 (Controller → Hlas). The pages hear it as a `voice_volume` frame
     with by: 'kacey' and `was`, say where it landed and offer one-click undo. */
  const words = (v) => (v === 0 ? 'ticho (0 %)' : `${v} %`);
  ctx.tools.define({
    name: 'app_voice_volume',
    description:
      'Hlasitost tvého vlastního hlasu (čtení odpovědí nahlas) na pánových zařízeních, 0–100 %. Hudbu to nemění. ' +
      'status = jak nahlas teď mluvíš; set = nastav přesně (percent); louder / quieter = o kus hlasitěji / tišeji ' +
      `(o ${VOICE_STEP} %, nebo o by). Jen když o to pán řekne („mluv tišeji“, „dej hlasitost na 40“). ` +
      'Změna platí od další věty; pán ji vidí v Controlleru (Hlas → Hlasitost Kacey).',
    schema: {
      action: z.enum(['status', 'set', 'louder', 'quieter']),
      percent: z.number().min(0).max(100).optional().describe('set: nová hlasitost v procentech, 0–100.'),
      by: z.number().min(1).max(100).optional().describe(`louder / quieter: o kolik procent (výchozí ${VOICE_STEP}).`),
    },
    handler: async ({ action, percent, by }) => {
      try {
        const was = readVolume();
        const now = was.percent;
        if (action === 'status') {
          return ok(`Mluvíš na ${words(now)}` + (was.by === 'kacey' ? ' — naposledy jsi ji nastavila ty.' : '.'));
        }
        let next;
        if (action === 'set') {
          if (typeof percent !== 'number') return fail('Na kolik procent? (percent: 0–100)');
          next = clampVolume(percent);
        } else {
          next = stepVolume(now, action, by);
        }
        if (next === now) {
          return ok(now === 100 && action === 'louder' ? 'Už mluvíš naplno (100 %) — víc přidá jen reproduktor.'
            : now === 0 && action === 'quieter' ? 'Už jsi úplně potichu (0 %).'
            : `Hlasitost už je ${words(now)} — nic jsem neměnila.`);
        }
        const out = writeVolume(next, { by: 'kacey' });
        // The undo is the value as it was: the pages offer "Vrátit na <was>".
        ctx.frames.broadcast({ type: 'voice_volume', ...out, was: now });
        return ok(`Hlasitost tvého hlasu: ${words(now)} → ${words(next)}. Platí od další věty.` +
          (next === 0 ? ' Pán tě teď neuslyší — odpovídej i tak, čte to.' : ''));
      } catch (err) { return fail(err.message); }
    },
  });

  ctx.tools.instructions(
    'Hlas: který model přepisuje pánovo diktování (Whisper small, large v3, turbo nebo Parakeet), ukáže a přepne app_stt. ' +
    'Jak nahlas mluvíš ty sama („mluv tišeji“, „hlasitost na 40“), ukáže a nastaví app_voice_volume.',
  );

  ctx.describe(() => {
    const v = readVolume();
    return { title: 'Hlas', text: `Hlasitost Kacey ${v.percent} %${v.by === 'kacey' ? ' (nastavila Kacey)' : ''}; přepis řeči: ${stt.label(stt.choice())}.` };
  });

  ctx.health(() => ({ ok: true, detail: `hlasitost ${readVolume().percent} %, přepis ${stt.choice()}` }));
}
