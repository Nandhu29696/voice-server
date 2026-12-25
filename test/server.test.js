'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, sign } = require('../server');

const SECRET = 'x'.repeat(32);

const VOICES = { en: [{ id: 'en-1', label: 'Female 1' }, { id: 'en-2', label: 'Male 1' }], hi: [{ id: 'hi-1', label: 'Female 1' }] };

async function start(t, overrides = {}, extra = {}) {
  const calls = [];
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-test-'));
  const provider = {
    id: 'fake', contentType: 'audio/mpeg', extension: 'mp3',
    voices: async () => VOICES,
    synthesize: async ({ text, lang, voice }) => { calls.push([lang, voice, text]); await new Promise((r) => setTimeout(r, 20)); return Buffer.from('AUDIO:' + text); },
    ...overrides,
  };
  const server = createServer({ secret: SECRET, provider, cacheDir, languages: ['en', 'hi', 'ta'], log: () => {}, ...extra });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); fs.rmSync(cacheDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const speak = (body, headers = {}) => fetch(base + '/voice/speak', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { base, speak, calls };
}
function signed(over = {}) {
  const p = { exp: Math.floor(Date.now() / 1000) + 600, uid: 7, lang: 'en', translate: true, text: 'What is a key? “Größe” ₹5', ...over };
  return { ...p, sig: sign(SECRET, p) };
}

test('health', async (t) => {
  const { base } = await start(t);
  assert.deepEqual(await (await fetch(base + '/voice/health')).json(), { ok: true, provider: 'fake' });
});

test('signed text is spoken, then served from the cache', async (t) => {
  const { speak, calls } = await start(t);
  const r = await speak(signed());
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'audio/mpeg');
  assert.match(await r.text(), /^AUDIO:What is a key/);
  assert.equal((await speak(signed({ uid: 8 }))).status, 200);   // another student, same question
  assert.equal(calls.length, 1);
});

test('simultaneous requests generate the audio once', async (t) => {
  const { speak, calls } = await start(t);
  const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => speak(signed({ uid: i }))));
  assert.ok(rs.every((r) => r.status === 200));
  assert.equal(calls.length, 1);
});

test('altered or expired requests are refused', async (t) => {
  const { speak, calls } = await start(t);
  for (const change of [{ text: 'Say something else' }, { uid: 9 }, { exp: 9999999999 }, { lang: 'hi' }, { translate: false }, { sig: '0'.repeat(64) }]) {
    assert.equal((await speak({ ...signed(), ...change })).status, 403, JSON.stringify(change));
  }
  const old = await speak(signed({ exp: 1000 }));
  assert.equal(old.status, 403);
  assert.equal((await old.json()).error, 'expired');
  assert.equal(calls.length, 0);
});

test('malformed and oversized requests are refused', async (t) => {
  const { speak, base } = await start(t);
  for (const b of ['{', 'null', '[]', '{}', signed({ text: '' }), signed({ text: 'a'.repeat(2001) }), { ...signed(), sig: 'zz' }]) {
    assert.equal((await speak(b)).status, 400);
  }
  assert.equal((await speak('x'.repeat(20000))).status, 413);
  assert.equal((await fetch(base + '/voice/speak')).status, 405);
  assert.equal((await fetch(base + '/etc')).status, 404);
});

test('each student has their own request limit', async (t) => {
  const { speak } = await start(t);
  for (let i = 0; i < 60; i++) assert.equal((await speak(signed())).status, 200);
  assert.equal((await speak(signed())).status, 429);
  assert.equal((await speak(signed({ uid: 8 }))).status, 200);
});

test('a provider failure gives 503 and is retried next time', async (t) => {
  let fail = true;
  const { speak } = await start(t, { synthesize: async () => { if (fail) throw new Error('down'); return Buffer.from('ok'); } });
  assert.equal((await speak(signed())).status, 503);
  fail = false;
  assert.equal((await speak(signed())).status, 200);
});

test('only local pages get CORS access', async (t) => {
  const { speak } = await start(t);
  assert.equal((await speak(signed(), { Origin: 'http://localhost:8000' })).headers.get('access-control-allow-origin'), 'http://localhost:8000');
  assert.equal((await speak(signed(), { Origin: 'http://localhost.evil.com' })).headers.get('access-control-allow-origin'), null);
});

test('a short secret is rejected', () => {
  assert.throws(() => createServer({ secret: 'short', provider: {}, cacheDir: '.' }), /32/);
});

test('options list only languages that have a voice', async (t) => {
  const { base } = await start(t);
  const o = await (await fetch(base + '/voice/options')).json();
  assert.equal(o.translate, false);
  assert.deepEqual(o.languages.map((l) => l.code), ['en', 'hi']);
});

test('options recover after the provider was down', async (t) => {
  let up = false;
  const { base } = await start(t, { voices: async () => { if (!up) throw new Error('down'); return VOICES; } });
  assert.equal((await fetch(base + '/voice/options')).status, 503);
  up = true;
  assert.equal((await fetch(base + '/voice/options')).status, 200);
});

test('voices are cached separately and must be on the list', async (t) => {
  const { speak, calls } = await start(t);
  for (const voice of ['en-1', 'en-2', 'en-1']) assert.equal((await speak({ ...signed(), voice })).status, 200);
  assert.deepEqual(calls.map((c) => c[1]), ['en-1', 'en-2']);
  assert.equal((await speak({ ...signed(), voice: 'expensive' })).status, 400);
});

test('translation is done once per language and spoken in that language', async (t) => {
  const asked = [];
  const { speak, calls } = await start(t, {}, { translate: async (text, from, to) => { asked.push([from, to]); return 'अनुवाद'; } });
  assert.equal((await speak({ ...signed(), to: 'hi' })).status, 200);
  assert.equal((await speak({ ...signed({ uid: 8 }), to: 'hi' })).status, 200);
  assert.deepEqual(asked, [['en', 'hi']]);
  assert.deepEqual(calls, [['hi', 'hi-1', 'अनुवाद']]);
  assert.equal((await speak({ ...signed(), to: 'ta' })).status, 400);   // no voice
});

test('translation switched off is refused', async (t) => {
  const { speak } = await start(t);
  assert.equal((await speak({ ...signed(), to: 'hi' })).status, 400);
});

test('an exam that blocks translation is refused, even when already translated', async (t) => {
  const { speak } = await start(t, {}, { translate: async () => 'अनुवाद' });
  const blocked = signed({ translate: false });
  assert.equal((await speak({ ...signed(), to: 'hi' })).status, 200);
  assert.equal((await speak({ ...blocked, to: 'hi' })).status, 400);
  assert.equal((await speak({ ...blocked, to: 'hi', translate: true })).status, 403);   // forged
  assert.equal((await speak(blocked)).status, 200);                                     // own language
});
