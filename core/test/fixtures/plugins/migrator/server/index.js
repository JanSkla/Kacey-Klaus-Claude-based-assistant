export async function start(ctx) {
  ctx.describe(() => ({ title: 'Migrace', text: `věcí: ${ctx.db.get(`SELECT COUNT(*) AS n FROM ${ctx.db.t('thing')}`).n}` }));
}
