/**
 * stickies — server. Ported from Kacey 1 (KC 1.0.23): stickies.js, the
 * /api/stickies* routes of server.js, app_sticky (and the LÍSTEČKY part of
 * app_read) of app-tools.js, db.js kacey_sticky.
 *
 *   - notes in p_stickies_sticky (migrations/), imported once from Kacey 1's
 *     kacey_sticky and the draft's settings.stickies;
 *   - HTTP: the Kacey 1 paths /api/stickies…, and the same under /p/stickies/;
 *   - every change goes out as a `stickies` frame (created, changed, deleted,
 *     cleared, restored; `origin` = the page that made it) and as the local
 *     event `stickies.changed`;
 *   - Kacey's app_sticky (clear only after a yes);
 *   - ctx.describe(): the LÍSTEČKY block of app_read;
 *   - service stickies.v1 (README.md);
 *   - a preview with no notes gets one sample note.
 */

import express from 'express';
import { z } from 'zod';

import { createStickies, TEXT_MAX } from './stickies.js';

export const DESCRIBE_TITLE = 'LÍSTEČKY (na ploše počítače, přes všechny stránky)';

const stickyCount = (n, all = false) => {
  if (n === 1) return all ? 'ten jeden lísteček' : '1 lísteček';
  return n < 5 ? `${all ? 'všechny ' : ''}${n} lístečky` : `${all ? 'všech ' : ''}${n} lístečků`;
};
const ok = (text) => ({ content: [{ type: 'text', text }] });
const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });

export async function start(ctx) {
  const st = createStickies({
    db: ctx.db,
    emit: (ev) => {
      ctx.frames.broadcast({ type: 'stickies', ...ev });
      ctx.events.emit('stickies.changed', { event: ev.event, id: ev.id || null, ids: ev.ids || null, by: ev.by }, { local: true });
    },
  });

  /* ---- HTTP: /api/stickies… (unstripped) and /p/stickies/… (stripped) ---- */
  const r = ctx.routes;
  const origin = (b) => String((b && b.origin) || '').slice(0, 40);
  const err = (res, e, status = 400) => res.status(status).json({ ok: false, error: e?.message || 'Lísteček se nepodařilo uložit.' });
  const P = (p) => ['/api/stickies' + p, p || '/'];

  r.get(P(''), (req, res) => {
    try { res.json({ ok: true, stickies: st.list() }); } catch (e) { ctx.log(`list failed: ${e?.message || e}`); err(res, { message: 'Lístečky se nepodařilo načíst.' }, 500); }
  });
  r.post(P(''), express.json({ limit: '64kb' }), (req, res) => {
    const b = req.body || {};
    try { res.json({ ok: true, sticky: st.create({ text: b.text, x: b.x, y: b.y, w: b.w, h: b.h, origin: origin(b) }) }); } catch (e) { err(res, e); }
  });
  r.delete(P(''), (req, res) => {
    try { res.json({ ok: true, stickies: st.removeAll({ origin: String(req.query.origin || '').slice(0, 40) }) }); } catch (e) { ctx.log(`clear failed: ${e?.message || e}`); err(res, { message: 'Lístečky se nepodařilo smazat.' }, 500); }
  });
  r.post(P('/restore'), express.json({ limit: '16kb' }), (req, res) => {
    const b = req.body || {};
    try { res.json({ ok: true, stickies: st.restoreMany(b.ids, { origin: origin(b) }) }); } catch (e) { err(res, e, 404); }
  });
  r.patch(P('/:id'), express.json({ limit: '64kb' }), (req, res) => {
    const b = req.body || {};
    const part = {};
    for (const k of ['text', 'x', 'y', 'w', 'h']) if (k in b) part[k] = b[k];
    try {
      const note = st.update(req.params.id, part, { origin: origin(b) });
      if (note) res.json({ ok: true, sticky: note });
      else res.status(404).json({ ok: false, error: 'Takový lísteček není — možná už je smazaný.' });
    } catch (e) { err(res, e, 500); }
  });
  r.delete(P('/:id'), (req, res) => {
    const note = st.remove(req.params.id, { origin: String(req.query.origin || '').slice(0, 40) });
    if (note) res.json({ ok: true, sticky: note });
    else res.status(404).json({ ok: false, error: 'Takový lísteček není — možná už je smazaný.' });
  });
  r.post(P('/:id/restore'), express.json({ limit: '4kb' }), (req, res) => {
    try { res.json({ ok: true, sticky: st.restore(req.params.id, { origin: origin(req.body) }) }); } catch (e) { err(res, e, 404); }
  });

  /* ---- Kacey ------------------------------------------------------------ */
  ctx.tools.instructions('Lístečky na ploše počítače (app_sticky): napsat, přepsat, smazat, smazat všechny (až po pánově ano), vrátit. Čte je app_read (LÍSTEČKY).');
  ctx.tools.define({
    name: 'app_sticky',
    description: 'Lísteček na ploše počítače — zůstane na očích přes všechny stránky, dokud ho pán nesmaže. ' +
      'Napiš nový (add), přepiš (edit), smaž (remove), smaž všechny (clear — až když to pán potvrdí) ' +
      'nebo vrať naposledy smazané (restore). Jen když o lísteček pán řekne; ' +
      'úkol s termínem patří do úkolů (app_task_add). Na telefonu lístečky vidět nejsou.',
    schema: {
      action: z.enum(['add', 'edit', 'remove', 'clear', 'restore']).describe(
        'add = nový lísteček, edit = přepsat text, remove = smazat jeden, clear = smazat všechny, ' +
        'restore = vrátit naposledy smazaný lísteček (po clear všechny).'),
      text: z.string().max(TEXT_MAX).optional().describe('add / edit: text lístečku, krátce, jak to řekl pán.'),
      which: z.string().optional().describe('edit / remove: id (vypíše app_read, LÍSTEČKY) nebo slova z textu („ten o mámě“).'),
      sure: z.boolean().optional().describe('clear: true jen když pán na otázku „Smazat všech N lístečků?“ odpověděl ano.'),
    },
    handler: async ({ action, text, which, sure }) => {
      try {
        if (action === 'add') {
          const body = String(text || '').trim();
          if (!body) return fail('Prázdný lísteček — co na něj napsat?');
          const n = st.create({ text: body, by: 'kacey' });
          return ok(`Lísteček (${n.id}) je na ploše počítače, vpravo nahoře: „${n.text}“.`);
        }
        if (action === 'clear') {
          const all = st.list();
          if (!all.length) return ok('Na ploše žádné lístečky nejsou — není co mazat.');
          if (sure !== true) {
            return ok(`Nic jsem nesmazala. Zeptej se pána: „Smazat ${stickyCount(all.length, true)}?“ ` +
              `Až řekne ano, zavolej clear se sure: true. Lístečky:\n${st.describe(all)}`);
          }
          const gone = st.removeAll({ by: 'kacey' });
          return ok(`Smazáno ${stickyCount(gone.length)} — do dne je vrátí tlačítko Vrátit na počítači nebo restore.`);
        }
        if (action === 'restore') {
          const back = st.restoreLast({ by: 'kacey' });
          return ok(`${back.length === 1 ? 'Vrácen 1 lísteček' : `Vráceno ${stickyCount(back.length)}`} na plochu počítače, kde byly: ` +
            back.map((n) => `„${n.text.replace(/\s+/g, ' ').trim() || 'prázdný'}“`).join(', ') + '.');
        }
        const n = st.find(which);
        if (!n) return fail(`Nevím, který lísteček. Lístečky:\n${st.describe()}`);
        if (action === 'edit') {
          const body = String(text || '').trim();
          if (!body) return fail('Prázdný text — smazat ho je remove.');
          st.update(n.id, { text: body }, { by: 'kacey' });
          return ok(`Lísteček (${n.id}) přepsán: „${body}“.`);
        }
        st.remove(n.id, { by: 'kacey' });
        return ok(`Lísteček „${n.text.replace(/\s+/g, ' ').trim() || 'prázdný'}“ smazán — pán ho do dne vrátí tlačítkem Vrátit.`);
      } catch (e) { return fail(e.message); }
    },
  });

  /* ---- app_read (core describe aggregator) ------------------------------- */
  ctx.describe(() => ({ title: 'Lístečky', raw: true, text: `${DESCRIBE_TITLE}:\n${st.describe()}` }));

  /* ---- stickies.v1 (README.md) ------------------------------------------- */
  ctx.services.provide('stickies.v1', {
    list: () => st.list(),
    get: (id) => st.get(id),
    add: (text, opts = {}) => st.create({ text, by: opts.by === 'user' ? 'user' : 'kacey' }),
    update: (id, part) => st.update(id, part || {}, { by: 'kacey' }),
    remove: (id) => st.remove(id, { by: 'kacey' }),
    find: (ref) => st.find(ref),
    describe: () => st.describe(),
  });

  /* ---- previews ---------------------------------------------------------- */
  ctx.previewSeed(async () => { st.seedSample(); });
  if (!ctx.candidate && ctx.config.PREVIEW) {
    try { if (st.seedSample()) ctx.log('ukázkový lísteček pro náhled'); } catch (e) { ctx.log(`ukázkový lísteček se nepovedl: ${e.message}`); }
  }

  ctx.health(() => ({ ok: true, detail: `${st.list().length} lístečků` }));
}
