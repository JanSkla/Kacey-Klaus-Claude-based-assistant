/* Kacey 1 -> Kacey 2. The self-update kept no tables, only kacey_kv rows in
   klaus.db (read-only handle here):

     upgrade.job        the one job (a restart in the middle of a step is handled
                        by the lane's init(), as in Kacey 1)      -> kv 'job'
     upgrade.last       the last switch ("Hotovo. Nová verze běží") -> kv 'last'
     upgrade.sessions   the chats that asked for an improvement   -> kv 'sessions'
     settings.tools['mcp__kacey-app__app_upgrade_request'] === false
                        the Controller's switch, OFF              -> ctx.tools.deny

   Idempotent: every key is copied only while the plugin has none yet;
   skipped when klaus.db or kacey_kv is absent. The git branches and the
   worktrees (KACEY_UPGRADE_DIR) are on disk and stay where they are. */

const KEYS = [['upgrade.job', 'job'], ['upgrade.last', 'last'], ['upgrade.sessions', 'sessions']];
const TOOL = 'mcp__kacey-app__app_upgrade_request';

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_kv'`).get();
  if (!has) return;
  const read = (key) => {
    const row = legacy.prepare('SELECT value FROM kacey_kv WHERE key = ?').get(key);
    if (!row) return undefined;
    try { return JSON.parse(row.value); } catch { return undefined; }
  };
  for (const [from, to] of KEYS) {
    const value = read(from);
    if (value === undefined || value === null) continue;
    if (ctx.kv.get(to, null) != null) continue;
    ctx.kv.set(to, value);
  }
  const settings = read('settings');
  const tools = settings && typeof settings.tools === 'object' ? settings.tools : null;
  if (tools && tools[TOOL] === false && ctx.tools && typeof ctx.tools.deny === 'function') {
    ctx.tools.deny(['app_upgrade_request']);
  }
}
