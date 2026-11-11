/**
 * storage plugin — Kacey's agent tool app_storage (ported from Kacey 1
 * app-tools.js makeStorage; same name, schema, texts and behaviour).
 *
 * Needs the turn: a photo to save comes from the chat (`turn.images`), and
 * open shows the screen on the page that asked (`turn.send`). What she writes
 * appears on every open Úložiště through the `storage` frame.
 */

import { z } from 'zod';

import { describe, matchesWords } from './store.js';

const IMAGE_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

function ok(text) { return { content: [{ type: 'text', text }] }; }
function fail(text) { return { content: [{ type: 'text', text }], isError: true }; }

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
}

export const INSTRUCTIONS =
  'Soubory mezi pánovým počítačem a telefonem (Úložiště) spravuje app_storage: co tam je, text nebo fotku ' +
  'z chatu uložit jako soubor, smazat, vrátit, otevřít.';

export const DESCRIPTION =
  'Pánovo Úložiště — soubory, které si posílá mezi počítačem a telefonem (zůstanou, dokud je nesmaže). ' +
  'list = co tam je (query = slova z názvu), write = ulož text jako soubor („pošli mi ten seznam na telefon“), ' +
  'save_image = ulož fotku z chatu jako soubor (ne do Galerie), delete / restore = smaž / vrať smazané (do dne), ' +
  'open = otevři pánovi obrazovku Úložiště (s files[0] rovnou ten soubor). Obsah nahraných souborů nečteš.';

export const SCHEMA = {
  action: z.enum(['list', 'write', 'save_image', 'delete', 'restore', 'open']),
  query: z.string().max(120).optional().describe('list: slova z názvu. Prázdné = všechny, nejnovější první.'),
  name: z.string().max(200).optional().describe('write / save_image: název souboru i s příponou („Nákupní seznam.txt“).'),
  text: z.string().max(200000).optional().describe('write: obsah souboru.'),
  image: z.number().int().min(1).max(4).optional().describe('save_image: kolikátý obrázek z poslední zprávy s obrázky (od 1).'),
  files: z.array(z.string().max(200)).max(50).optional().describe('delete / restore / open: id (vypíše list) nebo slova z názvu.'),
};

/**
 * The handler. `turn` = { images: [] | () => [], send(frame) } — the skeleton
 * passes resolved values (core/plugins/llm.js resolveTurn); a function is
 * accepted too so the Kacey 1 test shape ({ images: () => [...] }) still works.
 */
export function makeHandler(store) {
  return async function appStorage({ action, query: q, name, text, image = 1, files = [] }, turn = {}) {
    try {
      if (action === 'list') {
        const all = store.list().files;
        if (!all.length) return ok('Úložiště je prázdné.');
        const want = String(q || '').trim();
        const hits = want ? all.filter((f) => matchesWords(f.name, want)) : all;
        if (!hits.length) return ok(`Žádný soubor se tak nejmenuje (v úložišti je ${all.length}).`);
        const shown = hits.slice(0, 40);
        return ok(`${hits.length} z ${all.length} souborů, nejnovější první:\n${describe(shown)}` +
          (hits.length > shown.length ? `\n… a ${hits.length - shown.length} dalších.` : ''));
      }
      if (action === 'write') {
        const body = String(text ?? '');
        if (!body.trim()) return fail('Prázdný soubor — co do něj napsat? (text)');
        let fname = String(name || '').trim() || `Od Kacey ${stamp()}`;
        if (!/\.[a-z0-9]{1,8}$/i.test(fname)) fname += '.txt';
        const f = store.write({ name: fname, type: /\.(md|markdown)$/i.test(fname) ? 'text/markdown' : 'text/plain', data: body });
        return ok(`Uloženo do Úložiště: „${f.name}“ (${f.id}). Pán si ho stáhne na kterémkoli zařízení.`);
      }
      if (action === 'save_image') {
        const imgs = typeof turn?.images === 'function' ? turn.images() : turn?.images;
        const img = (Array.isArray(imgs) ? imgs : [])[image - 1];
        if (!img) return fail('V téhle konverzaci žádnou fotku nemám — popros pána, ať ji pošle, nebo ať ji nahraje rovnou do Úložiště.');
        const ext = IMAGE_EXT[img.media_type] || 'jpg';
        let fname = String(name || '').trim() || `Fotka z chatu ${stamp()}`;
        if (!/\.[a-z0-9]{1,8}$/i.test(fname)) fname += '.' + ext;
        const f = store.write({ name: fname, type: img.media_type, data: Buffer.from(img.data, 'base64') });
        return ok(`Fotka je v Úložišti jako „${f.name}“ (${f.id}).`);
      }
      if (action === 'open') {
        const f = files.length ? store.find(files[0]) : null;
        if (files.length && !f) return fail(`Soubor „${files[0]}“ v úložišti není. Seznam vrátí list.`);
        turn?.send?.({ type: 'storage', event: 'open', id: f?.id || null });
        return ok(f ? `Otevřela jsem pánovi „${f.name}“.` : 'Úložiště je pánovi otevřené.');
      }
      if (!files.length) return fail('Které soubory? (files: id nebo slova z názvu)');
      const lookup = action === 'delete' ? store.find : store.findDeleted;
      const found = [], missing = [];
      for (const ref of files) {
        const f = lookup(ref);
        if (f && !found.some((x) => x.id === f.id)) found.push(f); else if (!f) missing.push(ref);
      }
      if (!found.length) return fail(`Nic takového ${action === 'delete' ? 'v úložišti není' : 'se do dne nesmazalo'}: ${missing.join(', ')}.`);
      const done = action === 'delete' ? store.remove(found.map((f) => f.id)) : store.restore(found.map((f) => f.id));
      const names = done.map((f) => `„${f.name}“`).join(', ');
      const head = action === 'delete' ? `Smazáno: ${names}. Pán je do dne vrátí tlačítkem Vrátit (nebo restore).` : `Zpátky v úložišti: ${names}.`;
      return ok(head + (missing.length ? `\nNenašla jsem: ${missing.join(', ')}.` : ''));
    } catch (err) { return fail(err.message); }
  };
}

export function defineTools(ctx, store) {
  ctx.tools.instructions(INSTRUCTIONS);
  ctx.tools.define({ name: 'app_storage', description: DESCRIPTION, schema: SCHEMA, handler: makeHandler(store) });
}
