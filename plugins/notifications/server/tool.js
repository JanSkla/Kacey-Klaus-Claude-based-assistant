/**
 * notifications plugin — Kacey's tool app_notifications (ported from Kacey 1
 * app-tools.js notificationsRead; same name, schema, texts and behaviour).
 * Read only — except marking them read, which is what "díky, to stačí" after
 * a readout means. Sensitive rows (login codes, secret notifications) come
 * back without their text (describe()).
 */

import { z } from 'zod';

import { describe, INSTAGRAM } from './store.js';

const ok = (text) => ({ content: [{ type: 'text', text }] });
const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });

export const INSTRUCTIONS = 'Oznámení z telefonu a zprávy z Instagramu čte app_notifications.';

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
