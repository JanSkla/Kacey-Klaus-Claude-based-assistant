/* Kacey 1 -> Kacey 2. The web plugin keeps no tables: the sources are rebuilt
   from the SDK's stored sessions, nothing is stored. The only Kacey 1 state
   is the Controller's tool switches for WebSearch / WebFetch, kept in
   klaus.db kacey_kv 'settings' -> .tools ({ WebSearch: false, ... }).

   They are copied (read-only handle) to ctx.kv 'legacy.toolSwitches' (shown by
   GET /p/web-search/status and the health line), and a tool that was switched
   OFF goes on the host's per-tool deny list (ctx.tools.deny, v2.0 addition) —
   the Inspect panel's switch, the Kacey 2 home of the Controller's one.

   Idempotent: skipped when klaus.db, kacey_kv or the key is absent; re-running
   overwrites the same kv value. */

const TOOLS = ['WebSearch', 'WebFetch'];

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_kv'`).get();
  if (!has) return;
  const row = legacy.prepare(`SELECT value FROM kacey_kv WHERE key = 'settings'`).get();
  if (!row) return;
  let settings = null;
  try { settings = JSON.parse(row.value); } catch { return; }
  const tools = settings && typeof settings.tools === 'object' ? settings.tools : null;
  if (!tools) return;
  const out = {};
  for (const name of TOOLS) if (Object.prototype.hasOwnProperty.call(tools, name)) out[name] = tools[name] !== false;
  if (!Object.keys(out).length) return;
  ctx.kv.set('legacy.toolSwitches', out);
  const off = Object.keys(out).filter((n) => out[n] === false);
  if (off.length && ctx.tools && typeof ctx.tools.deny === 'function') ctx.tools.deny(off);
}
