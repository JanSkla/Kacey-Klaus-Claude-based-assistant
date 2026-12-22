/**
 * notifications plugin — Kacey's tool app_notifications (ported from Kacey 1
 * app-tools.js notificationsRead; same name, schema, texts and behaviour).
 * Read only — except marking them read, which is what "díky, to stačí" after
 * a readout means. Sensitive rows (login codes, secret notifications) come
 * back without their text (describe()).
 */

import { z } from 'zod';

import { describe, INSTAGRAM } from './store.js';
import { describe as describeWatcher, resolveApp } from './watch.js';

const ok = (text) => ({ content: [{ type: 'text', text }] });
const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });

export const INSTRUCTIONS = 'Oznámení z telefonu a zprávy z Instagramu čte app_notifications. ' +
  '„Dej vědět, až mi napíše …“ je hlídač zpráv, app_watch.';

export function defineTool(ctx, { store, markRead }) {
  ctx.tools.define({
    name: 'app_notifications',
    description:
      'Oznámení z pánova telefonu (přeposílá je aplikace Kacey na Androidu). ' +
      '"unread" = co je nepřečtené, ze všech aplikací. "apps" = přehled po aplikacích. ' +
      '"dm" = konverzace ze soukromých zpráv Instagramu; s conversation vrátí celé vlákno. ' +
      '"mark_read" označí jako přečtené (s conversation jen to vlákno, s app_package jen tu aplikaci, ' +
      'bez nich všechno) — jen když to pán chce nebo když jsi mu je právě přečetla. ' +
      'Nečti zprávy doslova, pokud o to pán nepožádá; řekni kdo píše a o co jde.',
    schema: {
      action: z.enum(['unread', 'apps', 'dm', 'mark_read']),
      conversation: z.string().max(300).optional().describe('Název vlákna (jméno nebo skupina), jak ho vrátil "dm".'),
      app_package: z.string().max(200).optional().describe('Balíček aplikace, např. "com.instagram.android".'),
      limit: z.number().int().min(1).max(200).optional(),
    },
    handler: async ({ action, conversation, app_package, limit }) => {
      try {
        if (action === 'apps') {
          const rows = store.apps();
          return ok(rows.length
            ? rows.map((a) => `- ${a.app} (${a.package}): ${a.unread} nepřečtených z ${a.total}, poslední ${a.last_at.slice(0, 16)}`).join('\n')
            : 'Z telefonu zatím žádná oznámení nepřišla.');
        }
        if (action === 'unread') {
          const rows = store.list({ unread: true, package: app_package, limit: limit || 60 });
          return ok(rows.length ? `Nepřečtené (${rows.length}), nejnovější nahoře:\n${rows.map(describe).join('\n')}` : 'Nic nepřečteného.');
        }
        if (action === 'dm') {
          const pkg = app_package || INSTAGRAM;
          if (conversation) {
            const rows = store.thread(pkg, conversation, { limit: limit || 60 });
            return ok(rows.length ? `Vlákno „${conversation}“, nejstarší nahoře:\n${rows.map(describe).join('\n')}` : `Vlákno „${conversation}“ neznám.`);
          }
          const rows = store.threads(pkg, { limit: limit || 30 });
          return ok(rows.length
            ? rows.map((t) => `- „${t.conversation}“${t.group ? ' (skupina)' : ''}: ${t.unread} nepřečtených, poslední ${describe(t.last).slice(2)}`).join('\n')
            : 'Žádné zprávy z Instagramu.');
        }
        const changed = markRead(conversation || app_package
          ? { package: app_package || INSTAGRAM, conversation }
          : { all: true });
        return ok(`Označeno jako přečtené: ${changed}.`);
      } catch (err) {
        return fail(`${err.message}. Nic se nezměnilo.`);
      }
    },
  });
}

/* Hlídač zpráv (watch.js): "dej vědět, až mi napíše Petr na Instagramu". "add"
   starts nothing by itself: it opens the Hlídat zprávy dialog on the page that
   asked (a `watch_ask` frame), filled in, and the owner's Hlídat starts it. */
export function defineWatchTool(ctx, { store, watchers }) {
  ctx.tools.define({
    name: 'app_watch',
    description:
      'Hlídač zpráv: když pánovi napíše vybraný člověk (nebo vlákno, třeba skupina) v jedné aplikaci, ' +
      'zazní na telefonu krátké oznámení se zvukem a otevřená Kacey na počítači blikne a cinkne. ' +
      'Hlídač skončí po první zprávě. "add" otevře pánovi v chatu dialog Hlídat zprávy, předvyplněný ' +
      '(who = jméno, přezdívka nebo název vlákna, jak ho ukazuje oznámení; app = název aplikace — "Instagram", ' +
      'když pán neřekne jinou; "kdekoli" = jakákoli aplikace); hlídat se začne, až ho pán potvrdí. ' +
      '"list" ukáže hlídače, "pause"/"resume" vypne a zapne, "remove" smaže (podle id z "list"). ' +
      'Přehled hlídačů má pán na vlastní obrazovce Hlídač zpráv. ' +
      'Jak se jmenuje vlákno, zjistíš přes app_notifications "dm", pokud si nejsi jistá.',
    schema: {
      action: z.enum(['add', 'list', 'pause', 'resume', 'remove']),
      who: z.string().max(80).optional(),
      app: z.string().max(80).optional().describe('Např. "Instagram", "WhatsApp", "kdekoli". Výchozí Instagram.'),
      id: z.string().max(40).optional(),
    },
    handler: async ({ action, who, app, id }, turn = {}) => {
      try {
        if (action === 'list') {
          const rows = watchers.list();
          return ok(rows.length ? rows.map(describeWatcher).join('\n') : 'Žádný hlídač neběží.');
        }
        if (action === 'add') {
          const target = resolveApp(app ?? 'Instagram', store.apps());
          if (!target) return fail(`Aplikaci „${app}“ z telefonu neznám. Dialog jsem neotevřela.`);
          const name = String(who || '').trim();
          if (typeof turn.send !== 'function') {
            const w = watchers.add({ who: name, ...target, origin: 'kacey' });
            return ok(`Hlídám: ${describeWatcher(w).slice(2)}. Až se ozve, telefon pípne a počítač blikne; pak hlídač skončí.`);
          }
          turn.send({ type: 'watch_ask', who: name, app: target.package ? target.app : 'kdekoli' });
          return ok(`Pánovi se v chatu otevřel dialog Hlídat zprávy: ${name || '(kdo — doplní pán)'} · ` +
            `${target.package ? target.app : 'kdekoli'}. Hlídat se začne, až ho potvrdí tlačítkem Hlídat — řekni mu to jednou větou.`);
        }
        if (!id) return fail('Chybí id hlídače — zjisti ho přes "list".');
        if (action === 'remove') { watchers.remove(id); return ok('Hlídač smazán.'); }
        const w = watchers.setActive(id, action === 'resume');
        return ok(`${w.active ? 'Zapnuto' : 'Vypnuto'}: ${describeWatcher(w).slice(2)}.`);
      } catch (err) {
        return fail(`${err.message} Nic se nezměnilo.`);
      }
    },
  });
}
