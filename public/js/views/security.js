/* =========================================================================
   PŘIHLÁŠENÍ in Nastavení: who is signed in, the display by the bed, the
   password and the PIN (core/auth.js, /api/auth/*).

   Drawn only from a computer or a phone. The display itself gets one button,
   Zamknout; without a password set the section says how to turn it on.
   ========================================================================= */

import { el, fill } from '../core/el.js';
import { say } from '../ui/toast.js';
import { confirmSheet, openModal } from '../core/plugins.js';
import * as ui from '../sdk/ui.js';

var host = null, seen = null;

function ask(url, body) {
  return fetch(url, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return Object.assign({ status: r.status }, b, { ok: r.ok && b.ok !== false }); }); })
    .catch(function () { return { ok: false, status: 0, error: 'Kacey teď neodpovídá.' }; });
}

function when(iso) {
  var d = new Date(iso), mins = (Date.now() - d) / 60000;
  if (mins < 90) return 'naposledy před chvílí';
  var same = d.toDateString() === new Date().toDateString();
  return 'naposledy ' + (same ? 'dnes v ' + d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' }));
}

/** Do it, say how it went, draw the state again. */
function act(url, body, done) {
  return ask(url, body).then(function (b) {
    say(b.ok ? done : b.error || 'Nepovedlo se to.');
    load();
    return b.ok;
  });
}

function removeDevice(d) {
  confirmSheet(d.name + ' se hned odpojí. Znovu se přihlásí jen heslem.', { title: 'Odhlásit zařízení', ok: 'Odhlásit', cancel: 'Nechat', danger: true })
    .then(function (yes) { if (yes) act('/api/auth/devices/remove', { id: d.id }, d.name + ': odhlášeno'); });
}

function lockAll() {
  confirmSheet('Odhlásí se všechna ostatní zařízení a displej u postele se zamkne. Tohle zařízení zůstane přihlášené.', { title: 'Zamknout všechno', ok: 'Zamknout všechno', cancel: 'Nechat', danger: true })
    .then(function (yes) { if (yes) act('/api/auth/lock-all', {}, 'Všechno ostatní je odhlášené a zamčené'); });
}

/* A new password or PIN, always with the present password. */
function change(what) {
  var pin = what === 'pin', values = { password: '', a: '', b: '' };
  var line = el('p.field__err', { role: 'alert' });
  var secret = function (label, key, digits) {
    var input = el('input.input', { type: 'password', maxlength: digits ? 12 : 200, autocomplete: key === 'password' ? 'current-password' : 'new-password', inputmode: digits ? 'numeric' : null, oninput: function (ev) { values[key] = ev.target.value; line.textContent = ''; } });
    return el('label.field', [el('span.field__cap', label), input]);
  };
  openModal({
    title: pin ? 'PIN displeje' : 'Změnit heslo',
    mount: function (body) {
      fill(body, ui.stack([
        secret('Současné heslo', 'password'),
        secret(pin ? 'Nový PIN, 6 až 12 číslic' : 'Nové heslo, aspoň 10 znaků', 'a', pin),
        secret(pin ? 'Nový PIN ještě jednou' : 'Nové heslo ještě jednou', 'b', pin),
        line
      ]));
    },
    actions: [
      { label: 'Zrušit' },
      { label: 'Uložit', kind: 'accent', run: function (close) {
        if (values.a !== values.b) { line.textContent = 'Obě zadání se neshodují.'; return; }
        ask(pin ? '/api/auth/pin/set' : '/api/auth/password', pin ? { password: values.password, pin: values.a } : { password: values.password, next: values.a }).then(function (b) {
          if (!b.ok) { line.textContent = (b.error || 'Nepovedlo se to.') + (b.wait ? ' (' + b.wait + ' s)' : ''); return; }
          close();
          say(pin ? 'PIN displeje je změněný' : 'Heslo je změněné');
          load();
        });
      } }
    ]
  });
}

function displayRow(d) {
  var control = d.open ? ui.button({ label: 'Zamknout', size: 'sm', onClick: function () { act('/api/auth/display', { open: false }, 'Displej u postele je zamčený'); } })
    : d.waiting ? ui.button({ label: 'Odemknout', size: 'sm', onClick: function () { act('/api/auth/display', { open: true }, 'Displej se do pár vteřin odemkne'); setTimeout(load, 4500); } })
    : null;
  return ui.row({ title: 'Displej u postele', meta: d.open ? 'odemčený' : d.waiting ? 'zamčený' : 'teď není připojený', trailing: control });
}

function draw() {
  if (!host) return;
  if (!seen) return fill(host, el('p.muted-3', 'Načítám…'));
  if (seen.off) return fill(host, [
    el('p.muted-3', 'Přihlášení je vypnuté: kdo se dostane k adrese Kacey, dostane se dovnitř. Zapne se heslem nastaveným přes SSH na kaceybody.')
  ]);
  if (seen.status === 403) return fill(host, ui.actions([
    { label: 'Zamknout displej', onClick: function () { ask('/api/auth/logout', {}); } }
  ]));
  if (!seen.ok) return fill(host, el('p.muted-3', seen.error || 'Nepovedlo se to načíst.'));
  fill(host, [
    el('div.lines', [displayRow(seen.display)].concat(seen.devices.map(function (d) {
      return ui.row({
        key: d.id, title: d.name, meta: d.me ? 'tohle zařízení' : when(d.seen),
        trailing: d.me ? null : ui.button({ label: 'Odhlásit', size: 'sm', ariaLabel: 'Odhlásit ' + d.name, onClick: function () { removeDevice(d); } })
      });
    }))),
    ui.actions([
      { label: 'Změnit heslo', onClick: function () { change('password'); } },
      { label: seen.display.pin ? 'Změnit PIN displeje' : 'Nastavit PIN displeje', onClick: function () { change('pin'); } },
      { label: 'Odhlásit tohle zařízení', onClick: function () { ask('/api/auth/logout', {}).then(function () { location.replace('/login'); }); } },
      { label: 'Zamknout všechno', kind: 'dangerghost', onClick: lockAll }
    ])
  ]);
}

function load() {
  return ask('/api/auth/devices').then(function (b) { seen = b; draw(); });
}

/** Draw the section into `node`; returns what loads it again (Nastavení opened). */
export function mountSecurity(node) { host = node; draw(); return load; }
