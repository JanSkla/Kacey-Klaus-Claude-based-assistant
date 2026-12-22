/**
 * Kacey 2 — candidates: which code may load, and undoing an accept
 * (SKELETON-API.md §8). Helpers of the PluginHost.
 *
 * The APPROVAL of a candidate is a hash of every file in its folder, kept in
 * core_kv 'candidates' as { [id]: { hash, withhold } }. The self-build lane
 * writes it after its gate; the host loads a candidate only while the folder
 * still has that hash. An entry with hash null is a HOLD (an agent is writing,
 * or a run was cut off): the folder is left alone at boot and on a rescan.
 */

import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { dropNamespace, namespaceTables, withoutForeignKeys } from '../db.js';

/**
 * sha256 over every path and byte in a folder. Anything that is not a plain
 * file or folder (a symlink, a junction, a socket) throws: such a tree has no
 * content that could be approved.
 */
export function treeHash(dir) {
  const h = createHash('sha256');
  const walk = (abs, rel) => {
    for (const name of readdirSync(abs).sort()) {
      const p = path.join(abs, name);
      const r = rel ? `${rel}/${name}` : name;
      const st = lstatSync(p);
      if (st.isDirectory()) { h.update(`d\0${r}\0`); walk(p, r); }
      else if (st.isFile()) { const buf = readFileSync(p); h.update(`f\0${r}\0${buf.length}\0`); h.update(buf); }
      else throw new Error(`${r}: odkaz nebo zvláštní soubor`);
    }
  };
  if (!lstatSync(dir).isDirectory()) throw new Error('složka je odkaz');
  walk(dir, '');
  return h.digest('hex');
}

/**
 * Put one plugin's data back as it was in a snapshot file (db.snapshot): its
 * tables with their rows and indexes, core_kv '<key>:*', its settings and its
 * migration records. Nobody else's rows are touched.
 */
export function restoreNamespace(k, file, { prefix, exclude = [], key }) {
  const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const mine = (name) => name.startsWith(prefix) && !exclude.some((e) => name.startsWith(e));
  k.db.exec(`ATTACH DATABASE '${String(file).replace(/'/g, "''")}' AS snap`);
  try {
    withoutForeignKeys(k, () => k.transaction(() => {
      dropNamespace(k, prefix, exclude);
      const objects = k.db.prepare('SELECT type, name, tbl_name, sql FROM snap.sqlite_master WHERE sql IS NOT NULL').all().filter((o) => mine(o.tbl_name));
      for (const t of objects.filter((o) => o.type === 'table')) {
        k.db.exec(t.sql);
        const cols = k.db.prepare(`PRAGMA main.table_info(${q(t.name)})`).all().map((c) => q(c.name)).join(', ');
        k.db.exec(`INSERT INTO main.${q(t.name)} (${cols}) SELECT ${cols} FROM snap.${q(t.name)}`);
      }
      for (const o of objects) if (o.type !== 'table') k.db.exec(o.sql);
      if (k.db.prepare("SELECT 1 FROM snap.sqlite_master WHERE name = 'sqlite_sequence'").get()) {
        for (const s of k.db.prepare('SELECT name, seq FROM snap.sqlite_sequence').all()) {
          if (!mine(s.name)) continue;
          k.db.prepare('DELETE FROM main.sqlite_sequence WHERE name = ?').run(s.name);
          k.db.prepare('INSERT INTO main.sqlite_sequence (name, seq) VALUES (?, ?)').run(s.name, s.seq);
        }
      }
      k.db.prepare('DELETE FROM main.core_migration WHERE plugin = ?').run(key);
      k.db.prepare('INSERT INTO main.core_migration SELECT * FROM snap.core_migration WHERE plugin = ?').run(key);
      const pre = `${key}:`;
      const where = 'WHERE substr(key, 1, ?) = ? OR key = ?';
      k.db.prepare(`DELETE FROM main.core_kv ${where}`).run(pre.length, pre, `settings:${key}`);
      k.db.prepare(`INSERT INTO main.core_kv SELECT * FROM snap.core_kv ${where}`).run(pre.length, pre, `settings:${key}`);
    }));
  } finally {
    k.db.exec('DETACH DATABASE snap');
  }
  return namespaceTables(k, prefix, exclude).map((t) => t.name);
}
