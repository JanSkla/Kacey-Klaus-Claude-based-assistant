/**
 * storage plugin — server entry (SKELETON-API.md §3/§4).
 *
 * Úložiště: files moved between the owner's devices. Ported from Kacey 1
 * (storage.js, server.js /api/storage*, app-tools.js app_storage, db.js
 * kacey_file) at KC 1.0.23.
 *
 * Where the bytes live (resolveDir):
 *   1. ctx.config.STORAGE_DIR — server.js passes Kacey 1's STORAGE_DIR
 *      (env KACEY_STORAGE_DIR, default <repo>/data/storage) so the existing
 *      files on kaceybody stay where they are: nothing is copied at the port;
 *   2. otherwise ctx.files.path('files') (data/plugins/storage/files).
 *   A candidate (storage@candidate) always writes to its own ctx.files folder
 *   and only READS the live folder, so trying a candidate never deletes or
 *   purges the owner's bytes.
 *
 * Frames:  `storage` { event: added|removed|restored, file|ids|files, origin }
 *          to every page; `storage` { event: 'open', id } to the asking chat.
 * Event:   `storage.changed` (local, for other plugins) with the same payload.
 * Service: storage.v1 (README.md).
 */

import path from 'node:path';

import { createStore, MAX_FILE_BYTES } from './store.js';
import { mountRoutes } from './routes.js';
import { defineTools } from './tools.js';

function resolveDir(ctx) {
  const configured = ctx.config?.STORAGE_DIR || ctx.config?.KACEY_STORAGE_DIR || null;
  if (ctx.candidate) {
    const liveDir = configured
      ? path.resolve(String(configured))
      : (ctx.config?.KACEY_DATA_DIR ? path.join(String(ctx.config.KACEY_DATA_DIR), 'plugins', ctx.id, 'files') : null);
    return { dir: ctx.files.path('files'), readDirs: liveDir ? [liveDir] : [], configured: false };
  }
  if (configured) return { dir: path.resolve(String(configured)), readDirs: [], configured: true };
  return { dir: ctx.files.path('files'), readDirs: [], configured: false };
}

export async function start(ctx) {
  const { dir, readDirs, configured } = resolveDir(ctx);

  const store = createStore({
    db: ctx.db,
    dir,
    readDirs,
    emit: (ev) => {
      ctx.frames.broadcast({ type: 'storage', ...ev });
      ctx.events.emit('storage.changed', ev, { local: true });
    },
  });

  mountRoutes(ctx, store);
  defineTools(ctx, store);

  ctx.services.provide('storage.v1', {
    list: () => store.list(),
    totals: () => store.totals(),
    get: (id) => store.get(id),
    find: (ref) => store.find(ref),
    pathOf: (id) => (store.get(id) ? store.pathOf(id) : null),
    write: (opts) => store.write(opts),
    remove: (ids, opts) => store.remove(ids, opts),
    restore: (ids, opts) => store.restore(ids, opts),
    maxFileBytes: () => MAX_FILE_BYTES,
  });

  ctx.health(() => {
    const t = store.totals();
    const missing = store.missingBytes();
    return {
      ok: missing === 0,
      detail: `${t.count} souborů, ${t.total_bytes} B; složka ${dir}${configured ? ' (STORAGE_DIR)' : ''}`
        + (readDirs.length ? `; čte i ${readDirs.join(', ')}` : '')
        + (missing ? `; ${missing} souborů nemá data na disku — zkontroluj STORAGE_DIR` : ''),
    };
  });

  // Samples for a candidate (host calls it on an empty namespace) and for the
  // whole-app preview (KACEY_PREVIEW, Kacey 1 seeded them at boot).
  ctx.previewSeed(async () => {
    const n = store.seedSamples();
    if (n) ctx.log(`storage: ${n} ukázkových souborů pro náhled`);
  });
  if (ctx.config?.PREVIEW && !ctx.candidate) {
    try { const n = store.seedSamples(); if (n) ctx.log(`storage: ${n} sample files for the preview`); } catch (err) { ctx.log(`storage samples not made: ${err.message}`); }
  }

  // The purge also runs on every list; once a day it runs regardless, so a
  // deleted 2 GB file does not wait for someone to open the screen.
  ctx.schedule.daily('04:10', () => store.purge(), 'purge');
}
