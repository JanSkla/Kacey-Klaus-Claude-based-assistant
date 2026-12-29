#!/usr/bin/env node
/**
 * Kacey's sign-in from the command line: the way in that never depends on
 * Kacey running, on her database or on a browser. Over SSH on kaceybody:
 *
 *   node tools/auth.mjs status      what is set
 *   node tools/auth.mjs password    set (or forget and set again) the password; turns the sign-in on
 *   node tools/auth.mjs pin         set the PIN of the bedside display
 *   node tools/auth.mjs off         turn the sign-in off (the password stays for `on`)
 *   node tools/auth.mjs on          turn it on again
 *   node tools/auth.mjs signout     sign every device out
 *
 * Kacey sees the change with the next request; she needs no restart. The
 * password is typed without being shown and never stands on a command line.
 * A file that cannot be read is put aside (auth.json.broken-…), not deleted.
 */

import { existsSync, readFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

import { PASSWORD_MIN, PIN_RE, authFile, createAuthStore, makeHash } from '../core/auth-store.js';

const cmd = process.argv[2] || 'status';
if (process.getuid?.() === 0) { console.error('Spusť to bez sudo: soubor musí patřit uživateli, pod kterým Kacey běží.'); process.exit(1); }

/* The service gets KLAUS_DB from /etc/kacey.env; a shell does not have it. Only the paths are taken from there. */
const env = { ...process.env };
try {
  for (const line of readFileSync('/etc/kacey.env', 'utf8').split('\n')) {
    const m = /^(KLAUS_DB|KACEY_DB|KACEY_DATA_DIR|KACEY_AUTH_FILE)=["']?(.*?)["']?\s*$/.exec(line);
    if (m && !env[m[1]]) env[m[1]] = m[2];
  }
} catch { /* not kaceybody */ }
let klaus = env.KLAUS_DB || null;
if (!klaus && !env.KACEY_AUTH_FILE) try { klaus = (await import('../config.js')).KLAUS_DB; } catch { /* beside the repo */ }
const file = authFile({ KLAUS_DB: klaus, env });

const piped = process.stdin.isTTY ? null : readFileSync(0, 'utf8').split(/\r?\n/);
function ask(question) {
  if (piped) return Promise.resolve(piped.shift() || '');
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    process.stdout.write(question);
    rl._writeToOutput = () => {};           // the answer is not shown
    rl.question('', (a) => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}
async function twice(what, ok, hint) {
  for (let i = 0; i < 3; i++) {
    const a = await ask(`${what}: `);
    if (!ok(a)) { console.log(hint); if (piped) break; continue; }
    if (a === await ask(`${what} ještě jednou: `)) return a;
    console.log('Neshoduje se to.');
    if (piped) break;
  }
  console.error('Nic se nezměnilo.');
  process.exit(1);
}

let store = createAuthStore(file);
if (store.state() === 'broken' && ['password', 'off'].includes(cmd)) {
  const aside = `${file}.broken-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  renameSync(file, aside);
  console.log(`Soubor nešel přečíst, odložen jako ${path.basename(aside)}.`);
  store = createAuthStore(file);
}

const need = () => { if (!store.get()?.password) { console.error('Heslo ještě není nastavené: node tools/auth.mjs password'); process.exit(1); } };

switch (cmd) {
  case 'status': {
    const s = store.get();
    console.log(`Soubor:    ${file}${existsSync(file) ? '' : ' (zatím není)'}`);
    console.log(`Přihlášení: ${{ on: 'zapnuté', off: 'vypnuté', broken: `NEJDE PŘEČÍST (${store.fault()})` }[store.state()]}`);
    console.log(`Heslo:     ${s?.password ? 'nastavené' : 'ne'}   PIN displeje: ${s?.pin ? 'nastavený' : 'ne'}`);
    for (const d of s?.devices || []) console.log(`  - ${d.name} (${d.kind === 'phone' ? 'telefon' : 'prohlížeč'}), naposledy ${d.seen.slice(0, 16).replace('T', ' ')} UTC`);
    break;
  }
  case 'password': {
    const p = await twice('Nové heslo', (a) => a.length >= PASSWORD_MIN && a.length <= 200, `Heslo musí mít aspoň ${PASSWORD_MIN} znaků.`);
    const hash = await makeHash(p);
    store.update((s) => { s.password = hash; s.enabled = true; });
    console.log('Heslo je nastavené a přihlášení zapnuté. Přihlášená zařízení zůstala přihlášená.');
    break;
  }
  case 'pin': {
    need();
    const p = await twice('Nový PIN displeje', (a) => PIN_RE.test(a), 'PIN musí mít 6 až 12 číslic.');
    const hash = await makeHash(p);
    store.update((s) => { s.pin = hash; });
    console.log('PIN je nastavený.');
    break;
  }
  case 'off':
    store.update((s) => { s.enabled = false; });
    console.log('Přihlášení je vypnuté: kdo se dostane k adrese Kacey, dostane se dovnitř. Zapnout: node tools/auth.mjs on');
    break;
  case 'on':
    need();
    store.update((s) => { s.enabled = true; });
    console.log('Přihlášení je zapnuté.');
    break;
  case 'signout':
    need();
    store.update((s) => { s.devices = []; });
    console.log('Všechna zařízení jsou odhlášená. Otevřené stránky se odpojí do půl minuty.');
    break;
  default:
    console.error('Použití: node tools/auth.mjs status | password | pin | off | on | signout');
    process.exit(2);
}
