// .kpz: zip write/read, the safety checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

import { readZip, writeZip, packDir, unpackTo, stripCommonRoot, safeEntryPath, MAX_KPZ_BYTES } from '../kpz.js';
import { workspace } from './_helpers.mjs';

test('round trip: store + deflate, utf-8 names, binary', () => {
  const big = 'Kacey mluví česky. '.repeat(500);
  const bin = Buffer.from([0, 1, 2, 255, 254, 0, 7]);
  const zip = writeZip([
    { path: 'manifest.json', data: '{"id":"x"}' },
    { path: 'server/index.js', data: big },
    { path: 'client/ikona-žluť.bin', data: bin },
  ]);
  const out = readZip(zip);
  assert.deepEqual(out.map((e) => e.path), ['manifest.json', 'server/index.js', 'client/ikona-žluť.bin']);
  assert.equal(out[1].data.toString('utf8'), big);
  assert.ok(zip.length < big.length, 'deflated');
  assert.deepEqual(out[2].data, bin);
});

test('packDir / unpackTo / stripCommonRoot', () => {
  const ws = workspace('kpz', { plugins: ['provider'] });
  try {
    const src = path.join(ws.pluginsDir, 'provider');
    const entries = readZip(packDir(src));
    assert.ok(entries.some((e) => e.path === 'manifest.json'));
    assert.ok(entries.some((e) => e.path === 'server/index.js'));
    const dest = path.join(ws.root, 'out');
    unpackTo(entries, dest);
    assert.equal(readFileSync(path.join(dest, 'server', 'lib.js'), 'utf8'), readFileSync(path.join(src, 'server', 'lib.js'), 'utf8'));
    const nested = stripCommonRoot(entries.map((e) => ({ ...e, path: `provider/${e.path}` })));
    assert.ok(nested.some((e) => e.path === 'manifest.json'));
    assert.ok(existsSync(dest));
  } finally { ws.cleanup(); }
});

function rawZip(name, data, { madeBy = (3 << 8) | 20, mode = 0o100644, method = 0, flags = 0x0800, badCrc = false } = {}) {
  // hand-built single-entry zip to exercise the refusals writeZip never produces
  const nameBuf = Buffer.from(name, 'utf8');
  const body = method === 8 ? deflateRawSync(data) : data;
  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(method, 8);
  lh.writeUInt32LE(0, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
  const ch = Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(madeBy, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(flags, 8);
  ch.writeUInt16LE(method, 10);
  ch.writeUInt32LE(badCrc ? 1234 : (crc32(data) >>> 0), 16);
  ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameBuf.length, 28);
  ch.writeUInt32LE((mode << 16) >>> 0, 38); ch.writeUInt32LE(0, 42);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + nameBuf.length, 12); end.writeUInt32LE(30 + nameBuf.length + body.length, 16);
  return Buffer.concat([lh, nameBuf, body, ch, nameBuf, end]);
}

test('refusals: .., absolute, symlink, encrypted, crc, size, garbage', () => {
  const data = Buffer.from('hello');
  assert.doesNotThrow(() => readZip(rawZip('ok.txt', data)));
  assert.throws(() => readZip(rawZip('../evil.js', data)), /'\.\.'/);
  assert.throws(() => readZip(rawZip('a/../../evil.js', data)), /'\.\.'/);
  assert.throws(() => readZip(rawZip('/etc/passwd', data)), /absolutní/);
  assert.throws(() => readZip(rawZip('C:/Windows/x', data)), /absolutní/);
  assert.throws(() => readZip(rawZip('\\\\server\\share', data)), /absolutní/);
  assert.throws(() => readZip(rawZip('link', data, { mode: 0o120777 })), /symbolický/);
  assert.throws(() => readZip(rawZip('enc', data, { flags: 0x0801 })), /šifrovaný/);
  assert.throws(() => readZip(rawZip('crc', data, { badCrc: true })), /CRC/);
  assert.throws(() => readZip(Buffer.from('not a zip at all, definitely not')), /zip/);
  assert.throws(() => readZip(Buffer.alloc(MAX_KPZ_BYTES + 1)), /20 MB/);
  // zip bomb guard: total uncompressed size
  const bomb = rawZip('bomb', Buffer.alloc(1024 * 1024), { method: 8 });
  assert.throws(() => readZip(bomb, { maxTotal: 1000 }), /rozbalený/);
  assert.throws(() => safeEntryPath('a\0b'), /neplatná/);
  assert.equal(safeEntryPath('./a//b/./c'), 'a/b/c');
  assert.throws(() => writeZip([{ path: '../x', data: 'x' }]), /'\.\.'/);
});
