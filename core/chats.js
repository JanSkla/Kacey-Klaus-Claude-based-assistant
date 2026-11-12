/**
 * Kacey 2 — the conversation history (the chat's "Historie konverzací").
 *
 * The Agent SDK keeps every session's transcript on disk; this keeps the list
 * of the ones that were chats with the owner (not night runs, not previews,
 * not framed copies), with a title from the first message. Resuming one is a
 * new socket with ?resume=<id>; its messages come from getSessionMessages().
 *
 * The list lives in kacey.db core_kv 'chat.sessions' (Kacey 1 kept it in
 * klaus.db kacey_kv; core migration 002_legacy_core copied it over once).
 *
 *   GET /api/chat/sessions        newest first, 60, each with the plugins'
 *                                 tags (ctx.history.tags)
 *   GET /api/chat/sessions/:id    the transcript: user / assistant text and,
 *                                 after each answer, the plugins' chat cards
 *                                 for that turn ({ role: 'card', frame },
 *                                 ctx.history.cards)
 */

import { getSessionMessages as sdkSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import express from 'express';

import { isTurnStart, NUDGE_START } from './session.js';

const KEY = 'chat.sessions';
const KEEP = 200;

/** The list over the skeleton's kv ({ kvGet, kvSet }). */
export function createChats(kv) {
  const chats = {
    list() {
      const all = kv.kvGet(KEY, []);
      return Array.isArray(all) ? all : [];
    },
    /** A turn of a chat with the owner: create the row (title = the first message) or move it up. */
    touch(id, text) {
      if (!id || !text) return;
      const all = chats.list();
      const now = new Date().toISOString();
      let row = all.find((c) => c.id === id);
      if (!row) { row = { id, started_at: now, title: '', count: 0 }; all.push(row); }
      if (!row.title) row.title = String(text).replace(/\s+/g, ' ').trim().slice(0, 80);
      row.count += 2;              // the question and its answer
      row.updated_at = now;
      all.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
      kv.kvSet(KEY, all.slice(0, KEEP));
    },
    has(id) { return chats.list().some((c) => c.id === id); },
  };
  return chats;
}

/** A stored session as the transcript shows it. `cards` = skeleton.historyCards(messages). */
export function transcriptOf(messages, cards = []) {
  const out = [];
  let turn = -1;
  const after = () => { if (turn >= 0) for (const frame of cards[turn] || []) out.push({ role: 'card', frame }); };
  for (const m of messages || []) {
    if (m.parent_tool_use_id) continue;
    const content = m.message?.content;
    if (m.type === 'user') {
      if (!isTurnStart(m)) continue;
      after(); turn++;
      if (typeof content === 'string') out.push({ role: 'user', text: content.split(NUDGE_START)[0] });
      else {
        const text = content.filter((b) => b.type === 'text').map((b) => b.text).join(' ').split(NUDGE_START)[0];
        const imgs = content.filter((b) => b.type === 'image').length;
        out.push({ role: 'user', text: text + (imgs ? ` [${imgs === 1 ? '1 obrázek' : `${imgs} obrázky`}]` : '') });
      }
    } else if (m.type === 'assistant' && Array.isArray(content)) {
      const text = content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
      if (text) out.push({ role: 'assistant', text });
    }
  }
  after();
  return out;
}

/**
 * The routes. `getSessionMessages(id, { dir })` defaults to the Agent SDK's
 * (a test injects its own: no transcripts on disk).
 */
export function chatsRouter(skel, { getSessionMessages = sdkSessionMessages, dir = process.cwd() } = {}) {
  const r = express.Router();
  const chats = skel.chats;

  r.get('/api/chat/sessions', (_req, res) => {
    /* Tags beside a conversation come from the plugins (ctx.history.tags):
       the self-build plugin marks the chats that asked for an improvement. */
    let tags = {};
    try { tags = skel.historyTags(); } catch { /* no tags */ }
    res.json({ sessions: chats.list().slice(0, 60).map((c) => ({ ...c, tags: tags[c.id] || [] })) });
  });

  r.get('/api/chat/sessions/:id', async (req, res) => {
    if (!chats.has(req.params.id)) return res.status(404).json({ error: 'Taková konverzace není.' });
    try {
      const messages = await getSessionMessages(req.params.id, { dir });
      res.json({ id: req.params.id, messages: transcriptOf(messages, skel.historyCards(messages)) });
    } catch (err) {
      skel.log(`[kacey] session ${req.params.id} not read: ${err.message}`);
      res.status(500).json({ error: 'Konverzaci se nepodařilo načíst.' });
    }
  });

  return r;
}
