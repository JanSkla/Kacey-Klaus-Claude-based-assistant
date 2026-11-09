import { z } from 'zod';

export async function start(ctx) {
  const demo = ctx.services.use('demo.v1');
  ctx.kv.set('enhanced', ctx.services.has('calendar.v1'));
  ctx.events.on('provider.ping', (p) => ctx.kv.set('lastPing', p));
  ctx.turn.onToolResult((evt) => ctx.kv.set('lastTool', evt.name));
  ctx.turn.context(() => { throw new Error('turn context spadl'); });
  ctx.tools.define({
    name: 'consumer_ask',
    description: 'Zeptá se služby demo.v1.',
    schema: { q: z.string() },
    handler: async ({ q }) => demo.echo(q),
  });
  ctx.describe(() => ({ title: 'Spotřebitel', text: 'běží' }));
  // the db capability is not declared: using it must throw
  try { ctx.db.t('x'); ctx.kv.set('dbDenied', false); } catch (e) { ctx.kv.set('dbDenied', e.code); }
}
