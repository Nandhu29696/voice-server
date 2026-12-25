'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createGoogle, splitBytes } = require('../providers/google');
const { createTranslator } = require('../translator');
const { createUsage } = require('../usage');
const { createServer, sign } = require('../server');

/* Stands in for Google: records requests, returns the documented reply shapes. */
function fakeGoogle(replies) {
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, headers: init.headers, body: init.body && JSON.parse(init.body) });
    const [, reply] = Object.entries(replies).find(([k]) => url.endsWith(k));
    return new Response(JSON.stringify(reply.body ?? reply), { status: reply.status ?? 200 });
  };
  return { fetchFn, seen };
}
const v = (name, ssmlGender) => ({ name, ssmlGender, languageCodes: [name.slice(0, 5)] });

test('Google voices: preferred type, otherwise the next one, Indian locale only', async () => {
  const { fetchFn } = fakeGoogle({ '/voices': { voices: [
    v('en-IN-Wavenet-B', 'MALE'), v('en-IN-Wavenet-A', 'FEMALE'), v('en-IN-Standard-A', 'FEMALE'), v('en-US-Wavenet-A', 'MALE'),
    v('te-IN-Standard-A', 'FEMALE'), v('ta-IN-Chirp3-HD-Zephyr', 'FEMALE')] } });
  const voices = await createGoogle({ apiKey: 'k', fetchFn }).voices(['en', 'te', 'ta']);
  assert.deepEqual(voices, {
    en: [{ id: 'en-IN-Wavenet-A', label: 'Female 1' }, { id: 'en-IN-Wavenet-B', label: 'Male 1' }],
    te: [{ id: 'te-IN-Standard-A', label: 'Female 1' }],
  });
});

test('Google speech: request shape, key in the header only, long text joined', async () => {
  const { fetchFn, seen } = fakeGoogle({ ':synthesize': { audioContent: Buffer.from('mp3').toString('base64') } });
  const text = 'नमस्ते दुनिया। '.repeat(150).trim();
  const audio = await createGoogle({ apiKey: 'k', fetchFn }).synthesize({ text, lang: 'hi', voice: 'hi-IN-Wavenet-A' });
  assert.ok(seen.length > 1);
  assert.equal(audio.toString(), 'mp3'.repeat(seen.length));
  assert.equal(seen.map((s) => s.body.input.text).join(' '), text);
  for (const s of seen) {
    assert.ok(Buffer.byteLength(s.body.input.text) <= 4500);
    assert.deepEqual(s.body.voice, { languageCode: 'hi-IN', name: 'hi-IN-Wavenet-A' });
    assert.equal(s.headers['X-Goog-Api-Key'], 'k');
    assert.ok(!s.url.includes('key='));
  }
});

test('splitBytes never exceeds the limit, even without spaces', () => {
  const parts = splitBytes('అ'.repeat(4000), 4500);
  assert.ok(parts.every((p) => Buffer.byteLength(p) <= 4500));
  assert.equal(parts.join('').replaceAll(' ', ''), 'అ'.repeat(4000));
});

test('Google errors carry the reason', async () => {
  const { fetchFn } = fakeGoogle({ '/voices': { status: 403, body: { error: { message: 'API not enabled' } } } });
  await assert.rejects(createGoogle({ apiKey: 'k', fetchFn }).voices(['en']), /403: API not enabled/);
  assert.throws(() => createGoogle({ apiKey: '' }), /VOICE_GOOGLE_API_KEY/);
});

test('translator', async () => {
  const { fetchFn, seen } = fakeGoogle({ '/v2': { data: { translations: [{ translatedText: 'नमस्ते' }] } } });
  assert.equal(await createTranslator({ apiKey: 'k', fetchFn })('Hello', 'en', 'hi'), 'नमस्ते');
  assert.deepEqual(seen[0].body, { q: 'Hello', source: 'en', target: 'hi', format: 'text' });
});

test('monthly limit survives a restart, blocks new audio, and resets next month', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-usage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let time = Date.UTC(2026, 11, 24);
  const make = () => createUsage({ file: path.join(dir, 'usage.json'), limits: { speech: 10, translate: 10 }, now: () => time });
  make().spend('speech', 8);
  assert.throws(() => make().spend('speech', 5), { code: 'limit_reached' });
  make().spend('translate', 10);

  const secret = 'x'.repeat(32);
  const provider = { id: 'p', paid: true, contentType: 'audio/mpeg', extension: 'mp3', voices: async () => ({ en: [{ id: 'a', label: 'A' }] }), synthesize: async () => Buffer.from('x') };
  const server = createServer({ secret, provider, languages: ['en'], usage: make(), cacheDir: dir, log: () => {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const p = { exp: Math.floor(Date.now() / 1000) + 60, uid: 1, lang: 'en', translate: true, text: 'too long now' };
  const r = await fetch(`http://127.0.0.1:${server.address().port}/voice/speak`, { method: 'POST', body: JSON.stringify({ ...p, sig: sign(secret, p) }) });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error, 'limit_reached');

  time = Date.UTC(2027, 0, 1);
  make().spend('speech', 10);
});
