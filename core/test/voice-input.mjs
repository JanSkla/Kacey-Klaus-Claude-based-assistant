/* v2.0 addition (plugin voice): public/js/core/voicehooks.js — the shell's
   seam to the microphone's owner. Pure (no DOM), so it runs in node:
   no provider = harmless no-ops and available() false; register / unregister
   (the last one wins; a stale unregister does nothing); a provider that
   throws does not take the shell down; the dictation sink outlives the
   provider; input filters take a command out of the composer.
   Plus static checks: the shell modules that used to import the voice
   modules (protocol, tts, labels, voicecast, app.js, kit) go
   through the seam, and the kit exports the voice additions. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const vh = await import(pathToFileURL(path.join(ROOT, 'public/js/core/voicehooks.js')).href);
const { voiceInput } = vh;

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

await test('no provider: every call is a no-op, nothing is available', () => {
  assert.equal(voiceInput.present(), false);
  assert.equal(voiceInput.available(), false);
  assert.equal(voiceInput.blocked(), false);
  for (const m of ['start', 'stop', 'toggle', 'resumeLoop', 'clearBaseText', 'noteSpoken', 'clearSpoken', 'restart']) voiceInput[m]();
});

await test('register / unregister: calls reach the provider, onChange follows, the last one wins', () => {
  const seen = [];
  const changes = [];
  voiceInput.onChange((p) => changes.push(p));
  const a = { available: () => true, stop: (hard) => seen.push(['stop', hard]), noteSpoken: (t) => seen.push(['spoken', t]) };
  const offA = voiceInput.register(a);
  assert.equal(voiceInput.present(), true);
  assert.equal(voiceInput.available(), true);
  voiceInput.stop();
  voiceInput.stop(false);
  voiceInput.noteSpoken(null);
  assert.deepEqual(seen, [['stop', true], ['stop', false], ['spoken', '']]);
  const offB = voiceInput.register({ available: () => false });
  assert.equal(voiceInput.available(), false);
  offA();                                      // stale: B stays
  assert.equal(voiceInput.present(), true);
  offB();
  assert.equal(voiceInput.present(), false);
  assert.deepEqual(changes, [true, true, false]);   // A, B, B gone (the stale offA said nothing)
});

await test('a provider that throws is logged, not fatal', () => {
  const err = console.error; console.error = () => {};
  try {
    const off = voiceInput.register({ available: () => { throw new Error('boom'); }, start: () => { throw new Error('boom'); } });
    assert.equal(voiceInput.available(), false);
    voiceInput.start();
    off();
  } finally { console.error = err; }
});

await test('the dictation sink lives in core, independent of the provider', () => {
  const fn = () => {};
  vh.setDictationSink(fn);
  assert.equal(vh.dictationSink(), fn);
  vh.setDictationSink('nope');
  assert.equal(vh.dictationSink(), null);
});

await test('input filters: true = handled (not sent); off() removes; a throwing one is skipped', () => {
  const err = console.error; console.error = () => {};
  try {
    const heard = [];
    const offBad = vh.addInputFilter(() => { throw new Error('boom'); });
    const off = vh.addInputFilter((t) => { heard.push(t); return t === 'ticho'; });
    assert.equal(vh.runInputFilters('ticho'), true);
    assert.equal(vh.runInputFilters('kolik je hodin'), false);
    off(); offBad();
    assert.equal(vh.runInputFilters('ticho'), false);
    assert.deepEqual(heard, ['ticho', 'kolik je hodin']);
  } finally { console.error = err; }
});

await test('static: the shell reaches the voice UX only through the seam', () => {
  const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');
  for (const p of ['public/app.js', 'public/js/net/protocol.js', 'public/js/voice/tts.js', 'public/js/ui/labels.js',
    'public/js/voice/voicecast.js', 'public/js/sdk/kit.js', 'public/js/debug.js']) {   // (the night view: the night-and-morning plugin, kit-only)
    const src = read(p);
    assert.doesNotMatch(src, /from '[./]*(?:js\/)?voice\/(?:recognition|barge|commands|wake|wake-panel|wake-monitor|server-stt)\.js'/, p);
    assert.doesNotMatch(src, /KaceyClosing/, `${p} must not read closing.js`);
  }
  const kit = read('public/js/sdk/kit.js');
  for (const name of ['voiceInput', 'inputFilter', 'orb', 'chatLog', 'sendInterrupt', 'noteInteraction', 'castTranscript']) {
    assert.match(kit, new RegExp(`\\b${name}: ${name}\\b`), `kit.${name}`);
  }
  const plugins = read('public/js/core/plugins.js');
  for (const name of ['feed', 'flush', 'hasSynth', 'mediaVolumeWorks', 'useVolume', 'closeChime', 'uiAudio', 'WAKE_CHIME_MS']) {
    assert.match(plugins, new RegExp(`\\b${name}: `), `voice.${name}`);
  }
  assert.match(read('public/js/voice/tts.js'), /export function useSpeechVolume\b/);
});

console.log(`voice-input: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
