import { z } from 'zod';
import { TAG } from './lib.js';
import { shout } from '../shared/util.js';

export async function start(ctx) {
  const t = ctx.db.t('item');
  ctx.services.provide('demo.v1', {
    echo: (x) => `echo:${x}`,
    add: (label) => Number(ctx.db.run(`INSERT INTO ${t} (label) VALUES (?)`, label).lastInsertRowid),
    count: () => ctx.db.get(`SELECT COUNT(*) AS n FROM ${t}`).n,
    tag: () => TAG,
    ping: (p) => ctx.events.emit('provider.ping', p),
  });
  // undeclared: must be skipped, not thrown
  ctx.services.provide('undeclared.v1', {});
  ctx.tools.define({ name: 'nope', description: 'undeclared', schema: {}, handler: () => 'x' });

  ctx.tools.instructions('Nástroje poskytovatele.');
  ctx.tools.define({
    name: 'demo_echo',
    description: 'Zopakuje text.',
    schema: { text: z.string() },
    handler: async ({ text }, turn) => `${shout(text)}|${turn.sessionId}|${JSON.stringify(turn.uiContext.provider ?? null)}`,
  });
  ctx.tools.define({ name: 'demo_fail', description: 'Selže.', schema: {}, handler: () => { throw new Error('nástroj spadl'); } });
  ctx.persona.fragment(() => `Pozdrav: ${ctx.settings.get('greeting')}`);
  ctx.turn.context((turn) => `provider-note ${turn.n ?? ''}`.trim());

  ctx.routes.get('/hello', (req, res) => res.json({ ok: true, tag: TAG, plugin: ctx.key }));
  ctx.routes.get('/boom', () => { throw new Error('route spadla'); });
  ctx.routes.get('/api/demo-legacy/ping', (req, res) => res.json({ ok: true, legacy: true, tag: TAG }));

  ctx.ws.on('provider.hello', (frame, conn) => conn.send({ type: 'provider.frame', echo: frame.text, candidate: ctx.candidate }));
  ctx.ws.on('undeclared.frame', () => {});

  let doc = { items: [] };
  ctx.appSection('demo', {
    read: () => doc,
    write: (value, { rev }) => {
      if (rev !== undefined && rev !== 1) { const e = new Error('stale'); e.code = 'CONFLICT'; throw e; }
      doc = value;
      return doc;
    },
  });
  ctx.describe(() => ({ title: 'Poskytovatel', text: `položek: ${ctx.db.get(`SELECT COUNT(*) AS n FROM ${t}`).n}` }));
  ctx.health(() => ({ ok: true, detail: `tag ${TAG}` }));
  ctx.previewSeed(async () => { ctx.db.run(`INSERT INTO ${t} (label) VALUES ('seeded')`); });

  ctx.schedule.every(60000, () => {}, 'refresh');
  ctx.schedule.daily('03:00', () => ctx.kv.set('nightlyRan', (ctx.kv.get('nightlyRan', 0) || 0) + 1), 'nightly');
  ctx.kv.set('started', { tag: TAG, candidate: ctx.candidate, dryRun: ctx.dryRun('speak') });
  ctx.events.on('clock.day', (p) => ctx.kv.set('lastDay', p.day));
  ctx.onStop(() => ctx.kv.set('onStopRan', true));
}

export async function stop(ctx) {
  ctx.kv.set('stopped', true);
}
