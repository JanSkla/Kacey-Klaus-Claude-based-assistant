/* =========================================================================
   calendar — the two short-lived klaus_memory processes (Kacey 1:
   server.js calendarWrite, calsync.js runTool).

   Reads go straight to klaus.db (ctx.memoryDb); writes and the sync must
   NOT, because klaus_memory owns real logic there — it recomputes
   conflicts, stamps updated_at and pushes through to Google / TimeTree. So
   each runs a Python script (server/py/) that drives MemoryService. A
   process per call rather than a daemon: they are rare, and a dead daemon
   fails silently (this project has been bitten by that).

   cfg: { PYTHON_BIN, KLAUS_DB, KLAUS_MEMORY_PYTHONPATH, KLAUS_CALENDARS,
   KLAUS_ENV_FILE } — the skeleton's ctx.config (server.js passes them).
   ========================================================================= */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'py');

/** → { ok, ... } as the script prints it, or { ok: false, error }. Never throws. */
export function runPython(script, cfg, { payload = null, timeoutMs = 30000, fallback = 'zápis selhal' } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(
        cfg.PYTHON_BIN || 'python',
        [
          // Same two flags as the MCP server: without them a write to an external
          // event fails with "neznámý kalendářní zdroj 'osobní'".
          path.join(PY, script), '--db', String(cfg.KLAUS_DB || ''),
          ...(cfg.KLAUS_CALENDARS && existsSync(cfg.KLAUS_CALENDARS) ? ['--calendars', cfg.KLAUS_CALENDARS] : []),
          ...(cfg.KLAUS_ENV_FILE && existsSync(cfg.KLAUS_ENV_FILE) ? ['--env', cfg.KLAUS_ENV_FILE] : []),
        ],
        { env: { ...process.env, PYTHONPATH: cfg.KLAUS_MEMORY_PYTHONPATH || '', PYTHONIOENCODING: 'utf-8' } },
      );
    } catch (e) {
      resolve({ ok: false, error: `nelze spustit python: ${e.message}` });
      return;
    }
    let out = '', err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: `nelze spustit python: ${e.message}` }); });
    child.on('close', () => {
      clearTimeout(timer);
      try { resolve(JSON.parse(out.trim())); } catch { resolve({ ok: false, error: (err || out || fallback).trim().slice(0, 300) }); }
    });
    child.stdin.on('error', () => { /* the process died before reading */ });
    if (payload !== null) child.stdin.end(JSON.stringify(payload), 'utf8');
    else child.stdin.end();
  });
}
