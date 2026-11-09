/* =========================================================================
   calendar — Kacey's tools (Kacey 1: app-tools.js calendarTentative,
   calendarSync). Same names, schemas, texts and behaviour; MCP server
   `calendar` (mcp__calendar__app_calendar_*; the Kacey 1 names
   mcp__kacey-app__app_calendar_* are aliased by the skeleton).

   The names say "calendar" on purpose: the page refreshes its calendar
   after any tool whose name does (net/protocol.js).

   Creating, changing and deleting events stay klaus_memory's own MCP tools
   (calendar_create / _update / _delete / _sync … — core memory, allowed:
   Kacey has write access to the calendar).
   ========================================================================= */

import { z } from 'zod';

export const INSTRUCTIONS =
  'Nejisté události kalendáře označuje app_calendar_tentative. ' +
  'Synchronizaci kalendářů a pozvánky bez odpovědi obstarává app_calendar_sync. ' +
  'Události samotné zakládá, mění a maže paměť (calendar_create, calendar_update, calendar_delete).';

const ok = (text) => ({ content: [{ type: 'text', text }] });
const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });

/* Local time: the calendar stores UTC ("…+00:00"), and she says the hour aloud. */
export function localStamp(iso) {
  const d = new Date(iso);
  return isNaN(d) ? String(iso || '')
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ` +
      `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function describeUnsure(e) {
  return `- (${e.event_id}) ${e.title || '(bez názvu)'} — ${localStamp(e.starts_at)}${e.source ? ` · ${e.source}` : ''}${e.note ? ` · ${e.note}` : ''}`;
}

export function syncLine(last) {
  if (!last) return 'Kalendář se zatím nesynchronizoval.';
  const when = localStamp(last.at);
  return last.ok
    ? `Poslední synchronizace ${when} (${last.by === 'night' ? 'v noci' : 'ručně'}) proběhla v pořádku` +
      `${last.invites ? `; pozvánek bez odpovědi: ${last.invites}` : ''}.`
    : `Poslední synchronizace ${when} se nepovedla: ${last.error_cs || 'kalendář neodpověděl'}.`;
}

function describeInvite(e) {
  return describeUnsure(e) + (e.status === 'tentative' ? ' · odpověď „Možná“' : ' · bez odpovědi');
}

/** define(def) = ctx.tools.define; changed(info) after a flag changed. */
export function defineTools(define, store, changed = () => {}) {
  define({
    name: 'app_calendar_tentative',
    description:
      'Nejisté události v kalendáři. action "mark" označí existující událost jako nejistou ' +
      '(„?“, „možná“, „k rozhodnutí“, plakát, na který pán možná půjde) — v kalendáři je pak ' +
      'čárkovaně. Událost nejdřív založ přes calendar_create a id vezmi z výsledku. ' +
      '"confirm" z ní udělá běžnou (pán jde / je to jisté). "list" vypíše všechny nejisté. ' +
      'Nejistá zůstane jen v Kacey — Google ani TimeTree ji neoznačí.',
    schema: {
      action: z.enum(['mark', 'confirm', 'list']),
      event_id: z.string().optional().describe('Id události (ev_…) pro mark a confirm.'),
      note: z.string().max(300).optional().describe('Na čem to záleží, např. "podle počasí" nebo "zeptat se Petra".'),
    },
    handler: async ({ action, event_id, note }) => {
      try {
        if (action === 'list') {
          const rows = store.listTentative();
          return ok(rows.length ? `Nejisté události:\n${rows.map(describeUnsure).join('\n')}` : 'Žádné nejisté události.');
        }
        if (!event_id) return fail('Chybí event_id. Nic se nezměnilo.');
        const ev = store.setTentative(event_id, action === 'mark', note || '');
        changed({ what: 'tentative', event_id, tentative: action === 'mark', origin: 'kacey' });
        return ok(action === 'mark'
          ? `Označeno jako nejisté: ${describeUnsure({ ...ev, note })}`
          : `Potvrzeno, už není nejisté: ${describeUnsure(ev)}`);
      } catch (err) {
        return fail(`${err.message}. Nic se nezměnilo.`);
      }
    },
  });

  define({
    name: 'app_calendar_sync',
    description:
      'Synchronizace kalendářů s Googlem a TimeTree a pozvánky, na které pán ještě neodpověděl. ' +
      '"sync" stáhne změny hned (trvá i desítky sekund; jinak běží každou noc sama) — jen když o to pán řekne ' +
      'nebo potřebuješ čerstvá data. "invites" vypíše nadcházející pozvánky bez odpovědi nebo s „Možná“ ' +
      '(v kalendáři mají otazník). "status" řekne, kdy a jak proběhla poslední synchronizace. ' +
      'Na pozvánku odpovídá pán sám v Google Kalendáři; po další synchronizaci otazník zmizí.',
    schema: { action: z.enum(['sync', 'invites', 'status']) },
    handler: async ({ action }) => {
      try {
        if (action === 'status') return ok(syncLine(store.syncState().last));
        if (action === 'sync') {
          const last = await store.runSync('user');
          if (!last.ok) return fail(`Synchronizace se nepovedla: ${last.error_cs || 'kalendář neodpověděl'}. Kalendář ukazuje stav z poslední úspěšné.`);
        }
        const rows = store.listOpen({ limit: 20 });
        const head = action === 'sync' ? 'Kalendář synchronizován. ' : '';
        return ok(rows.length
          ? `${head}Pozvánky čekající na odpověď (${rows.length}):\n${rows.map(describeInvite).join('\n')}`
          : `${head}Žádná pozvánka nečeká na odpověď.`);
      } catch (err) {
        return fail(err.message);
      }
    },
  });
}
