'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, sign } = require('../server');
const { createUsage } = require('../usage');
const { hasFfmpeg, withMp3 } = require('../compress');

const SECRET = 'x'.repeat(32);
function silence(seconds) {
  const data = Buffer.alloc(48000 * seconds);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

async function start(t, provider, extra = {}) {
  const cacheDir = extra.cacheDir || fs.mkdtempSync(path.join(os.tmpdir(), 'voice-rec-'));
  const server = createServer({ secret: SECRET, languages: ['en'], cacheDir, log: () => {}, ...extra,
    provider: { id: 'p', contentType: 'audio/wav', extension: 'wav', voices: async () => ({ en: [{ id: 'a', label: 'A' }] }), ...provider } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); fs.rmSync(cacheDir, { recursive: true, force: true }); });
  const speak = (over = {}, uid = 0) => {
    const p = { exp: Math.floor(Date.now() / 1000) + 60, uid, lang: 'en', translate: true, text: 'Hello' };
    return fetch(`http://127.0.0.1:${server.address().port}/voice/speak`, { method: 'POST', body: JSON.stringify({ ...p, sig: sign(SECRET, p), ...over }) });
  };
  return { speak, cacheDir };
}

test('check says whether audio is saved, without making it', async (t) => {
  let made = 0;
  const { speak } = await start(t, { synthesize: async () => { made++; return Buffer.from('x'); } });
  assert.equal((await (await speak({ check: true })).json()).saved, false);
  assert.equal(made, 0);
  await speak();
  assert.equal((await (await speak({ check: true })).json()).saved, true);
});

test('only the signed recorder skips the student limit', async (t) => {
  const { speak } = await start(t, { synthesize: async () => Buffer.from('x') });
  for (let i = 0; i < 65; i++) assert.equal((await speak()).status, 200);
  assert.equal((await speak({ uid: 0 }, 5)).status, 403);   // a student claiming uid 0
});

test('requests refused because Google is busy do not use up the monthly limit', async (t) => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-rec-'));
  const usage = createUsage({ file: path.join(cacheDir, 'usage.json'), limits: { speech: 5, translate: 5 } });
  let busy = true;
  const { speak } = await start(t, { paid: true, synthesize: async () => { if (busy) throw Object.assign(new Error('429'), { busy: true }); return Buffer.from('x'); } }, { usage, cacheDir });
  for (let i = 0; i < 3; i++) assert.equal((await speak()).status, 429);
  busy = false;
  assert.equal((await speak()).status, 200);
});

test('MP3 is much smaller, and older WAV recordings are converted, not bought again', async (t) => {
  if (!await hasFfmpeg('ffmpeg')) return t.skip('ffmpeg is not installed');
  let made = 0;
  const wav = { id: 'p', contentType: 'audio/wav', extension: 'wav', voices: async () => ({ en: [{ id: 'a', label: 'A' }] }), synthesize: async () => { made++; return silence(10); } };
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-rec-'));
  const before = await start(t, wav, { cacheDir });
  assert.equal((await (await before.speak()).arrayBuffer()).byteLength, 480044);
  const after = await start(t, withMp3(wav, 'ffmpeg'), { cacheDir });
  const r = await after.speak();
  assert.equal(r.headers.get('content-type'), 'audio/mpeg');
  const size = (await r.arrayBuffer()).byteLength;
  assert.ok(size > 50000 && size < 70000, String(size));
  assert.equal(made, 1);
});
