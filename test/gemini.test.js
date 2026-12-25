'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGemini } = require('../gemini');
const { createGeminiVoice } = require('../providers/gemini');
const { createGeminiTranslator } = require('../translator');

function fake(reply) {
  const seen = [];
  const fetchFn = async (url, init) => {
    const call = { url, headers: init.headers, body: init.body && JSON.parse(init.body) };
    seen.push(call);
    const { status = 200, body } = reply(call);
    return new Response(JSON.stringify(body), { status });
  };
  return { seen, gemini: createGemini({ apiKey: 'k', fetchFn, log: () => {} }) };
}
const ok = (part, finishReason = 'STOP') => ({ body: { candidates: [{ finishReason, content: { parts: [part] } }] } });
const wav = ok({ inlineData: { mimeType: 'audio/wav', data: Buffer.from('RIFF').toString('base64') } });

test('voices: native speakers only, tutors first, two per gender', async () => {
  const v = (id, gender, persona = '', language_code = 'hi-IN') => ({ id, gender, persona, language_code });
  const { gemini } = fake(() => ({ body: { voices: [v('a-10', 'female'), v('a-2', 'female'), v('t-1', 'female', 'Educational Tutor'), v('m-1', 'male'), v('us', 'male', '', 'en-US')] } }));
  assert.deepEqual(await createGeminiVoice({ gemini, models: ['tts'] }).voices(['hi']), {
    hi: [{ id: 't-1', label: 'Female 1' }, { id: 'a-2', label: 'Female 2' }, { id: 'm-1', label: 'Male 1' }],
  });
});

test('speech: request shape, and the key is only in the header', async () => {
  const { gemini, seen } = fake(() => wav);
  const audio = await createGeminiVoice({ gemini, models: ['tts'] }).synthesize({ text: 'Hello', voice: 't-1' });
  assert.equal(audio.toString(), 'RIFF');
  assert.equal(seen[0].headers['x-goog-api-key'], 'k');
  assert.ok(seen[0].url.endsWith('/models/tts:generateContent'));
  assert.equal(seen[0].body.contents[0].parts[0].text, 'Hello');
  assert.deepEqual(seen[0].body.generationConfig.speechConfig, { voiceConfig: { voice: 't-1' } });
});

test('the backup model is used after an error or a cut-off reply', async () => {
  for (const bad of [{ status: 429, body: { error: { message: 'quota' } } }, ok({ text: 'half' }, 'MAX_TOKENS'), { body: {} }]) {
    const { gemini, seen } = fake((c) => (c.url.includes('main') ? bad : ok({ text: ' अनुवाद ' })));
    assert.equal(await createGeminiTranslator({ gemini, models: ['main', 'backup'] })('Hello', 'en', 'hi'), 'अनुवाद');
    assert.equal(seen.length, 2);
  }
});

test('when every model fails the reason is reported', async () => {
  const { gemini } = fake(() => ({ status: 429, body: { error: { message: 'quota' } } }));
  await assert.rejects(createGeminiVoice({ gemini, models: ['a', 'b'] }).synthesize({ text: 'x', voice: 'v' }), /Gemini b HTTP 429: quota/);
  assert.throws(() => createGemini({ apiKey: '' }), /GEMINI_API_KEY/);
});

test('half-translated text goes to the backup model; added English brackets are dropped', async () => {
  const source = 'Pick one. Item 1: A collection of video files. Use SELECT (SQL).';
  const { gemini } = fake((c) => (c.url.includes('main') ? ok({ text: 'એક પસંદ કરો. Item 1: A collection of video files.' })
    : ok({ text: 'ఒకటి ఎంచుకోండి. డేటా (Structured data). SELECT (SQL).' })));
  const out = await createGeminiTranslator({ gemini, models: ['main', 'backup'] })(source, 'en', 'te');
  assert.equal(out, 'ఒకటి ఎంచుకోండి. డేటా. SELECT (SQL).');
});

test('a question that quotes English still gets the last model\'s answer', async () => {
  const { gemini } = fake(() => ok({ text: 'SELECT name FROM users ચલાવો' }));
  assert.equal(await createGeminiTranslator({ gemini, models: ['a', 'b'] })('Run SELECT name FROM users', 'en', 'gu'), 'SELECT name FROM users ચલાવો');
});

test('Google being busy is marked, so the student is told to wait', async () => {
  const { gemini } = fake(() => ({ status: 429, body: { error: { message: 'quota' } } }));
  await assert.rejects(createGeminiVoice({ gemini, models: ['a'] }).synthesize({ text: 'x', voice: 'v' }), { busy: true });
});
