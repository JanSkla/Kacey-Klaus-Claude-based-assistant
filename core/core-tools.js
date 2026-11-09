/**
 * Kacey 2 — the always-on core MCP server ("kacey-core").
 *
 * Tools that belong to the skeleton itself, not to any plugin, so they are
 * there whatever is enabled:
 *   layout_read  — the device roles' stored layouts and the blocks that exist
 *   layout_edit  — the layout mesh's edit operations (SKELETON-API §5.4),
 *                  applied by the browser (public/js/core/layout.js
 *                  applyLayoutOps), which also saves them; so the edit is
 *                  undoable there exactly like a hand edit.
 *
 * The handler does not write core_layout itself: the layout's default (no
 * stored row) is built by the client from the blocks registered in that
 * browser, so only the browser can apply an op to it faithfully. The tool
 * sends a `layout_ops` frame:
 *   - without `role`: to the chat that asked (the device the owner is on);
 *   - with `role`: to every open page; pages of that device role apply it.
 *
 * makeCoreServer() builds a fresh SDK server instance per query (one set per
 * chat session; a recycle builds another), like the plugin servers.
 */

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import { ROLES, readLayout } from './routes/layouts.js';

export const CORE_SERVER_NAME = 'kacey-core';
export const CORE_TOOL_NAMES = ['layout_read', 'layout_edit'].map((n) => `mcp__${CORE_SERVER_NAME}__${n}`);

const OPS = ['add', 'remove', 'move', 'resize', 'addPage', 'removePage', 'renamePage', 'reset', 'undo'];

const SizeValue = z.union([z.number().int(), z.string().regex(/^([+-]\d{1,2}|\d{1,2}|fill)$/)]);

export const LayoutOpSchema = z.object({
  op: z.enum(OPS).describe('Operace.'),
  page: z.string().max(64).optional().describe('Id stránky (výchozí "home").'),
  block: z.string().max(120).optional().describe('Id bloku, např. "core.chat", "core.rail", "<plugin>.<blok>" nebo "<plugin>.view:<pohled>".'),
  index: z.number().int().min(0).max(64).optional().describe('Pozice bloku na stránce (od 0); u move nová pozice, u addPage pozice stránky.'),
  from: z.number().int().min(0).max(64).optional().describe('U move: odkud (pozice), když není dán block.'),
  span: SizeValue.optional().describe('Šířka ve sloupcích (desktop/kiosk z 12, telefon ze 4) nebo relativně "+1"/"-1".'),
  rows: SizeValue.optional().describe('Výška v řádcích (1 řádek = 96 px), "fill" = do výšky stránky, nebo "+1"/"-1".'),
  title: z.string().max(80).optional().describe('Název stránky (addPage, renamePage).'),
});

/** The blocks that can be placed: the core two plus every running plugin's declared blocks and views. */
export function knownBlocks(skeleton) {
  const out = [
    { block: 'core.chat', title: 'Chat', plugin: 'core' },
    { block: 'core.rail', title: 'Postranní panel (čas, počasí, rutina, úkoly)', plugin: 'core' },
  ];
  let list = [];
  try { list = skeleton?.host?.list?.() || []; } catch { list = []; }
  for (const p of list) {
    if (!p.enabled || p.candidate) continue;
    for (const b of p.surfaces?.blocks || []) out.push({ block: `${p.id}.${b.id}`, title: b.title || b.id, plugin: p.id });
    for (const v of p.surfaces?.views || []) out.push({ block: `${p.id}.view:${v.id}`, title: `${v.title || v.id} (celý pohled)`, plugin: p.id });
  }
  return out;
}

function text(t) { return { content: [{ type: 'text', text: t }] }; }

/**
 * `turn` = { sessionId(), send(frame) } getters of the chat session;
 * `broadcast(frame)` reaches every open page.
 */
export function makeCoreServer({ skeleton = null, broadcast = () => {}, turn = {} } = {}) {
  const layoutRead = tool(
    'layout_read',
    'Přečti rozložení stránek aplikace (domovská stránka a další stránky s bloky) pro každý typ zařízení ' +
      '(phone, desktop, kiosk, bubble) a seznam bloků, které jde umístit. Zavolej před layout_edit.',
    {},
    async () => {
      const kdb = skeleton?.db;
      const lines = [];
      for (const role of ROLES) {
        let layout = null;
        try { layout = kdb?.db ? readLayout(kdb, role) : null; } catch { layout = null; }
        if (!layout) { lines.push(`${role}: výchozí rozložení (chat + postranní panel na stránce "home")`); continue; }
        lines.push(`${role}:`);
        for (const p of layout.pages || []) {
          lines.push(`  stránka "${p.id}" (${p.title || p.id}): ` +
            ((p.blocks || []).map((b, i) => `${i}:${b.block}[š${b.span ?? '?'} v${b.rows ?? '?'}]`).join(', ') || '(prázdná)'));
        }
      }
      lines.push('', 'BLOKY:');
      for (const b of knownBlocks(skeleton)) lines.push(`- ${b.block} — ${b.title}`);
      return text(lines.join('\n'));
    },
  );

  const layoutEdit = tool(
    'layout_edit',
    'Uprav rozložení stránek aplikace (bloky na stránce, stránky v navigaci). Operace: ' +
      'add {block, page?, index?, span?, rows?}, remove {block|index, page?}, move {block|from, index, page?}, ' +
      'resize {block|index, span?, rows?, page?}, addPage {title}, removePage {page}, renamePage {page, title}, ' +
      'reset (výchozí rozložení), undo (vrátit poslední změnu). Bez `role` se změna použije na zařízení, ' +
      'ze kterého pán právě píše; s `role` na všech otevřených zařízeních toho typu. ' +
      'Id bloků a stránek vypíše layout_read.',
    {
      ops: z.array(LayoutOpSchema).min(1).max(20).describe('Operace v pořadí; použijí se najednou jako jedna změna.'),
      role: z.enum(ROLES).optional().describe('Typ zařízení (phone, desktop, kiosk, bubble); bez něj to, ze kterého pán píše.'),
    },
    async ({ ops, role }) => {
      const frame = { type: 'layout_ops', ops, ...(role ? { role } : {}) };
      if (role) broadcast(frame);
      else if (typeof turn.send === 'function') turn.send(frame);
      else broadcast(frame);
      return text(`Odesláno do ${role ? `zařízení typu ${role}` : 'tohoto zařízení'}: ${ops.map((o) => o.op).join(', ')}. ` +
        'Stránka změnu použije a uloží; když se nepovede, ukáže pánovi chybu.');
    },
  );

  return createSdkMcpServer({
    name: CORE_SERVER_NAME,
    version: '1.0.0',
    instructions: 'Nástroje samotné aplikace Kacey: rozložení stránek (layout_read, layout_edit).',
    tools: [layoutRead, layoutEdit],
  });
}

/**
 * The core MCP servers for KaceySession's `coreMcpServers`: the given static
 * ones (klaus-memory) plus kacey-core as a getter, so every spread of the
 * object (each query start, each recycle) builds a fresh in-process server.
 */
export function coreServers(base, opts) {
  const out = { ...base };
  Object.defineProperty(out, CORE_SERVER_NAME, {
    enumerable: true,
    configurable: true,
    get: () => makeCoreServer(opts),
  });
  return out;
}
