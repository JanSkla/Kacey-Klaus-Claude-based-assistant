/**
 * journal — server. Ported from Kacey 1 (KC 1.0.23): appstate.js (journal
 * section), db.js (kacey_journal_entry), app-tools.js (app_journal_add and the
 * JOURNAL part of app_read).
 *
 *   - the entries live in p_journal_entry (migrations/), imported once from
 *     Kacey 1's kacey_journal_entry;
 *   - the legacy app-document section `journal` (GET /api/app,
 *     PUT /api/app/journal) is served from here (ctx.appSection), so any page
 *     still on store.js keeps working;
 *   - the ported views keep writing the section through the kit's store
 *     (optimistic patch, offline queue, origin echo-skip — §4.10);
 *   - /p/journal/entries[/:id] reads and writes one entry at a time (new;
 *     for other clients and plugin UIs — a stale list cannot drop an entry);
 *   - every write emits `journal.changed { origin, op, id, count }`;
 *   - Kacey's tool app_journal_add (same name, schema and answers as Kacey 1;
 *     the pages get app_changed { section: 'journal', undo } and offer
 *     Vrátit zpět, as before);
 *   - ctx.describe(): the JOURNAL block of app_read "all" — titles only;
 *   - service notes.v1 (README.md).
 */

import express from 'express';
import { z } from 'zod';

import { createStore } from './store.js';
import { describeEntries, wordCount } from '../shared/journal.js';

const ORIGIN_MAX = 64;
const cleanOrigin = (o) => (typeof o === 'string' && o ? o.slice(0, ORIGIN_MAX) : null);

export async function start(ctx) {
  const store = createStore(ctx);

  const changed = (op, { origin = null, id = null, title = null } = {}) => {
    ctx.events.emit('journal.changed', { origin, op, id, ...(title != null ? { title } : {}), count: store.count() });
  };

  /* ---- the legacy app-document section (SKELETON-API §4.10) ------------
     Kacey 1 shape: { entries: [...] }, oldest first. A write replaces the
     whole journal (Kacey 1 writeJournal); the skeleton broadcasts
     app_changed { section: 'journal', origin } after it. */
  ctx.appSection('journal', {
    read: () => ({ entries: store.list() }),
    write: (value, { origin } = {}) => {
      const out = store.replaceAll(value);
      changed('replace', { origin: cleanOrigin(origin) });
      return out;
    },
  });

  /* ---- HTTP: /p/journal/... --------------------------------------------- */
  const r = ctx.routes;
  r.use(express.json({ limit: '1mb' }));

  r.get('/entries', (_req, res) => {
    res.json({ ok: true, entries: store.list() });
  });

  r.get('/entries/:id', (req, res) => {
    const e = store.get(req.params.id);
    if (!e) return res.status(404).json({ ok: false, error: 'Zápis nenalezen.' });
    res.json({ ok: true, entry: e });
  });

  /* Upsert one entry: body { entry: {...}, origin } (or the entry itself). */
  r.put('/entries/:id', (req, res) => {
    const body = req.body || {};
    const input = body.entry && typeof body.entry === 'object' ? body.entry : body;
    if (!input || typeof input !== 'object' || Array.isArray(input)) return res.status(400).json({ ok: false, error: 'Chybí zápis.' });
    const existed = !!store.get(req.params.id);
    const entry = store.upsert({ ...input, id: req.params.id });
    const origin = cleanOrigin(body.origin || req.get('x-kacey-origin'));
    ctx.frames.broadcast({ type: 'app_changed', section: 'journal', origin: origin || 'http' });
    changed(existed ? 'update' : 'add', { origin, id: entry.id });
    res.json({ ok: true, entry });
  });

  r.delete('/entries/:id', (req, res) => {
    const removed = store.remove(req.params.id);
    if (!removed) return res.status(404).json({ ok: false, error: 'Zápis nenalezen.' });
    const origin = cleanOrigin(req.query.origin || req.get('x-kacey-origin'));
    ctx.frames.broadcast({ type: 'app_changed', section: 'journal', origin: origin || 'http' });
    changed('remove', { origin, id: removed.id });
    res.json({ ok: true, removed });
  });

  /* ---- Kacey's tool (Kacey 1 app-tools.js journalAdd) -------------------- */
  ctx.tools.define({
    name: 'app_journal_add',
    description: 'Ulož zápis do deníku. Používej, jen když to uživatel chce — deník je jeho ' +
      'vlastní text, ne tvoje poznámky o něm.',
    schema: {
      text: z.string().describe('Text zápisu.'),
      title: z.string().optional().describe('Nadpis. Když chybí, odvodí se z textu.'),
      tags: z.array(z.string()).optional().describe('Štítky.'),
    },
    handler: async ({ text, title, tags }) => {
      const body = String(text || '').trim();
      if (!body) return { content: [{ type: 'text', text: 'Prázdný zápis.' }], isError: true };
      /* Kacey 1: app_changed { section: 'journal', undo: the journal before }
         — every page reloads, says "Deník — změnila Kacey." and offers
         Vrátit zpět (the store writes the previous journal back). */
      const before = { entries: store.list() };
      const entry = store.add({ text: body, title, tags });
      ctx.frames.broadcast({ type: 'app_changed', section: 'journal', undo: before });
      changed('add', { origin: 'kacey', id: entry.id, title: entry.title });
      return `Zápis uložen: "${entry.title}" (${wordCount(body)} slov).`;
    },
  });

  /* ---- app_read "all" (core describe aggregator) ---------------------------
     Exactly Kacey 1's JOURNAL block: id, time, title, [rozepsané]. Never
     the text — a journal entry is local_only by default. */
  ctx.describe(() => ({ title: 'Journal', text: describeEntries(store.list()) }));

  /* ---- notes.v1 (README.md) --------------------------------------------- */
  ctx.services.provide('notes.v1', {
    /** Metadata of every entry, oldest first (no text). opts: { limit, unfinished } */
    list(opts = {}) {
      let out = store.list();
      if (opts.unfinished === true) out = out.filter((e) => e.unfinished);
      if (opts.unfinished === false) out = out.filter((e) => !e.unfinished);
      if (Number.isInteger(opts.limit) && opts.limit > 0) out = out.slice(-opts.limit);
      return out.map(store.meta);
    },
    /**
     * One entry. The text of a local_only entry (the default) is only handed
     * out with { includeLocal: true } — for readers that stay on this machine;
     * otherwise `text` is null. Never send a local_only text to a model.
     */
    get(id, opts = {}) {
      const e = store.get(id);
      if (!e) return null;
      return e.sensitivity === 'cloud_safe' || opts.includeLocal === true ? e : { ...e, text: null };
    },
    count: () => store.count(),
    /**
     * Search title, text and tags. Returns metadata plus `excerpt`; the
     * excerpt of a local_only entry is only given with { includeLocal: true }.
     */
    search(query, opts = {}) {
      const q = String(query || '').trim().toLowerCase();
      const limit = Number.isInteger(opts.limit) && opts.limit > 0 ? opts.limit : 20;
      const hits = store.list().filter((e) => !q
        || `${e.title} ${e.text} ${(e.tags || []).join(' ')}`.toLowerCase().includes(q)).reverse().slice(0, limit);
      return hits.map((e) => ({
        ...store.meta(e),
        excerpt: e.sensitivity === 'cloud_safe' || opts.includeLocal === true ? e.text.slice(0, 280) : null,
      }));
    },
    /** Add a finished entry (like app_journal_add). origin defaults to 'service'. */
    add({ text, title, tags, origin = 'service' } = {}) {
      const entry = store.add({ text, title, tags });
      ctx.frames.broadcast({ type: 'app_changed', section: 'journal', origin: cleanOrigin(origin) || 'service' });
      changed('add', { origin: cleanOrigin(origin), id: entry.id, title: entry.title });
      return entry;
    },
    /** The JOURNAL lines app_read shows (titles only). */
    describe: () => describeEntries(store.list()),
  });

  /* ---- candidates / previews: something to look at ------------------------ */
  ctx.previewSeed(async () => {
    if (store.count()) return;
    const day = (n, h) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(h, 12, 0, 0); return d.toISOString(); };
    store.upsert({ id: 'jpreview1', created: day(1, 22), updated: day(1, 22), title: 'Dlouhý den, ale dobrý',
      text: 'Dlouhý den, ale dobrý. Ráno běh, odpoledne konečně hotová prezentace. Večer klid.', tags: ['práce'], unfinished: false });
    store.upsert({ id: 'jpreview2', created: day(0, 9), updated: day(0, 9), title: 'Ráno',
      text: 'Ráno', tags: [], unfinished: true });
  });

  ctx.health(() => ({ ok: true, detail: `${store.count()} zápisů` }));
}
