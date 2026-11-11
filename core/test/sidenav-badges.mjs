/* v2.0 addition (plugin gallery): k.nav.badge reaches a plugin view's SMALLER
   nav entries too (the sidebar's "Další" group and the phone's Víc sheet), not
   only the primary ones. ui/sidenav.js is a browser module, so this is a static
   check: every generated entry carries a [data-nav-badge] span, which
   paintPluginBadges() fills from core/plugins.js navBadges. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = readFileSync(path.join(ROOT, 'public/js/ui/sidenav.js'), 'utf8');

const side = src.match(/side\.insertBefore\(el\('button\.sidenav__item'[\s\S]*?\), sideEnd\);/);
assert.ok(side, 'the sidebar makes smaller plugin entries');
assert.match(side[0], /el\('span\.sidenav__badge', \{ 'data-nav-badge': it\.go \}\)/, 'with a badge span');

const more = src.match(/more\.insertBefore\(el\('button\.morelist__row'[\s\S]*?\), moreEnd\);/);
assert.ok(more, 'the Víc sheet makes plugin rows');
assert.match(more[0], /el\('span\.morelist__meta', \{ 'data-nav-badge': it\.go \}\)/, 'with a meta span');

assert.match(src, /querySelectorAll\('\[data-nav-badge\]'\)/, 'paintPluginBadges fills every [data-nav-badge]');
console.log('sidenav-badges: 3 passed');
