/**
 * Kacey 2 — restarting the process (SKELETON-API.md §6, DECISIONS D1).
 *
 * One place for what POST /api/system/restart does, so a plugin with the
 * `system.restart` capability (ctx.system.restart, v2.0 addition, plugin
 * self-build: the core lane's switch) restarts exactly the same way:
 *
 *   KACEY_RESTART_CMD set  -> runs it detached              (how: 'cmd')
 *   config.shutdown given  -> calls it (server.js's graceful shutdown,
 *                             which ends in exit(1) for systemd)  (how: 'exit')
 *   otherwise              -> process.exit(1)               (how: 'exit')
 *
 * The answer comes first; the restart runs after `delayMs`.
 */

import { spawn } from 'node:child_process';

export function restartCommand(config = {}) {
  return process.env.KACEY_RESTART_CMD || config.KACEY_RESTART_CMD || '';
}

export function restartProcess({ config = {}, log = () => {}, reason = '', delayMs = 300 } = {}) {
  const cmd = restartCommand(config);
  const how = cmd ? 'cmd' : 'exit';
  log(`[system] restart požadován (${how})${reason ? ` — ${reason}` : ''}`);
  const t = setTimeout(() => {
    if (cmd) {
      try {
        const child = spawn(cmd, { shell: true, detached: true, stdio: 'ignore' });
        child.unref();
      } catch (e) {
        log('[system] restart příkaz selhal:', e.message);
      }
      return;
    }
    if (typeof config.shutdown === 'function') {
      Promise.resolve().then(() => config.shutdown('restart')).catch((e) => {
        log('[system] shutdown selhal:', e?.message || e);
        process.exit(1);
      });
    } else {
      process.exit(1);
    }
  }, delayMs);
  t.unref?.();
  return { how };
}
