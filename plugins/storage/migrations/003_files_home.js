/* 1.0.8: the files move home, into the plugin's own folder (ctx.files,
   <data>/plugins/storage/files). Until now they sat in <app>/data/storage,
   Kacey 1's folder. They are COPIED and every copy is checked by its size; the
   old folder stays as it is until the owner deletes it.

   Nothing to do when KACEY_STORAGE_DIR names a folder (it is served in place),
   and in a candidate (it reads the live folder). */

import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';

export async function up(ctx) {
  if (ctx.candidate || ctx.config?.STORAGE_DIR || !ctx.config?.OLD_DATA_DIR) return;
  const from = path.join(ctx.config.OLD_DATA_DIR, 'storage');
  if (!existsSync(from)) return;
  const to = ctx.files.path('files');
  mkdirSync(to, { recursive: true });
  let copied = 0;
  for (const { file_id: id } of ctx.db.all(`SELECT file_id FROM ${ctx.db.t('file')}`)) {
    if (path.basename(id) !== id) continue;
    const src = path.join(from, id), dst = path.join(to, id);
    if (!existsSync(src)) continue;                  // health() reports rows without bytes
    const size = statSync(src).size;
    if (existsSync(dst) && statSync(dst).size === size) continue;
    copyFileSync(src, dst);
    if (statSync(dst).size !== size) throw new Error(`soubor ${id} se nezkopíroval celý`);
    copied++;
  }
  ctx.log(`storage: ${copied} souborů zkopírováno z ${from} do ${to}`);
}
