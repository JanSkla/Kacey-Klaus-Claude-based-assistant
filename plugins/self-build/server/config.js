/**
 * self-build — its configuration, read from the environment exactly as Kacey 1
 * config.js did (the env names are unchanged, docs/RUNBOOK-kaceybody.md):
 *
 *   KACEY_SELFUPDATE=off   the feature is off (always off in a preview)
 *   KACEY_UPGRADE_DIR      where the branches are checked out (git worktrees)
 *   KACEY_PREVIEW_PORT     the branch preview's port (default PORT + 10)
 *   KACEY_UPGRADE_MODEL    the coding agent's model (default Kacey's)
 *   KACEY_UPGRADE_EFFORT   its effort (default high)
 *   KACEY_RESTART_CMD      how a switch restarts (core/restart.js reads it too)
 *   KACEY_UNIT             the systemd unit (default kacey)
 *   KACEY_UPGRADE_REPO     the running checkout (tests only point it elsewhere)
 */

import path from 'node:path';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** The repo the plugin runs from: plugins/<id> (or plugins/.<dir>/<id>) -> two (three) up. */
export function repoOf(dir) {
  const parent = path.dirname(dir);
  const up = path.basename(parent).startsWith('.') ? path.dirname(parent) : parent;
  return path.dirname(up);
}

export function readConfig({ env = (n) => process.env[n], config = {}, dir } = {}) {
  const PORT = Number(config.PORT) || Number(env('PORT')) || 8082;
  const PREVIEW = !!config.PREVIEW;
  const repo = env('KACEY_UPGRADE_REPO') || repoOf(dir);
  const effort = env('KACEY_UPGRADE_EFFORT');
  return {
    enabled: !PREVIEW && String(env('KACEY_SELFUPDATE') || '').toLowerCase() !== 'off',
    preview: PREVIEW,
    repo,
    upgradeDir: env('KACEY_UPGRADE_DIR') || path.join(repo, '..', 'kacey-upgrades'),
    previewPort: Number(env('KACEY_PREVIEW_PORT')) || PORT + 10,
    model: env('KACEY_UPGRADE_MODEL') || config.MODEL || undefined,
    effort: EFFORTS.includes(effort) ? effort : 'high',
    restartCmd: env('KACEY_RESTART_CMD') || '',
    unit: env('KACEY_UNIT') || 'kacey',
    version: config.VERSION || '0.0.0',
    klausDb: config.KLAUS_DB || null,
    kaceyDb: config.KACEY_DB || null,
  };
}
