/* 1.0.8: the brief's audio moves home, into the plugin's own folder (ctx.files,
   <data>/plugins/night-and-morning/brief-audio), from <app>/data/brief-audio.
   Copied; the old folder stays until the owner deletes it. A failed copy only
   costs the voice of an old brief, so it does not stop the plugin. */

import { cpSync, existsSync } from 'node:fs';
import path from 'node:path';

export async function up(ctx) {
  if (ctx.candidate || ctx.config?.BRIEF_AUDIO_DIR || !ctx.config?.OLD_DATA_DIR) return;
  const from = path.join(ctx.config.OLD_DATA_DIR, 'brief-audio');
  if (!existsSync(from)) return;
  const to = ctx.files.path('brief-audio');
  try { cpSync(from, to, { recursive: true }); ctx.log(`brief audio zkopírováno z ${from} do ${to}`); }
  catch (err) { ctx.log(`brief audio se nezkopírovalo: ${err.message}`); }
}
