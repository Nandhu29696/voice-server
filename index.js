'use strict';
const path = require('node:path');
const { loadVoiceEnv, list, isOff } = require('./config');
const { createServer } = require('./server');
const { createTranslator, createGeminiTranslator } = require('./translator');
const { createGemini } = require('./gemini');
const { createUsage } = require('./usage');
const { hasFfmpeg, withMp3 } = require('./compress');
const LANGUAGES = require('./languages');

const env = loadVoiceEnv();
const apiKey = env.VOICE_GOOGLE_API_KEY || '';
const models = (...names) => [...new Set(names.filter(Boolean))];
const gemini = () => createGemini({ apiKey: env.GEMINI_API_KEY });
const PROVIDERS = {
  gemini: () => require('./providers/gemini').createGeminiVoice({
    gemini: gemini(),
    models: models(env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts', env.GEMINI_TTS_FALLBACK_MODEL),
  }),
  google: () => require('./providers/google').createGoogle({ apiKey, types: env.VOICE_GOOGLE_TYPES ? list(env.VOICE_GOOGLE_TYPES) : undefined }),
  espeak: () => require('./providers/espeak').createEspeak({ binary: env.VOICE_ESPEAK_PATH }),
  windows: () => require('./providers/windows'),
};

/* Gemini when its key is set, otherwise Google Cloud, otherwise no translation. */
function translator() {
  if (isOff(env.VOICE_TRANSLATE)) return null;
  if (env.GEMINI_API_KEY) {
    return createGeminiTranslator({ gemini: gemini(), models: models(env.GEMINI_MODEL || 'gemini-3.5-flash-lite', env.GEMINI_FALLBACK_MODEL) });
  }
  return apiKey ? createTranslator({ apiKey }) : null;
}

function limit(name, fallback) {
  const n = Number(env[name] || fallback);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${name} must be a whole number`);
  return n;
}

async function main() {
  const name = env.VOICE_PROVIDER || '';
  if (!Object.hasOwn(PROVIDERS, name)) throw new Error(`VOICE_PROVIDER must be one of: ${Object.keys(PROVIDERS).join(', ')}`);
  const languages = list(env.VOICE_LANGUAGES || 'en');
  const unknown = languages.filter((c) => !Object.hasOwn(LANGUAGES, c));
  if (unknown.length) throw new Error(`VOICE_LANGUAGES has unknown codes: ${unknown.join(', ')}`);

  const cacheDir = path.join(__dirname, 'cache');
  const translate = translator();
  let provider = PROVIDERS[name]();
  if (provider.extension === 'wav') {
    const ffmpeg = env.VOICE_FFMPEG_PATH || 'ffmpeg';
    if (await hasFfmpeg(ffmpeg)) provider = withMp3(provider, ffmpeg);
    else console.error('[voice] WARNING: ffmpeg not found, so audio is not compressed (about 8 times larger). Install it and restart.');
  }
  const server = createServer({
    secret: env.VOICE_SIGNING_SECRET,
    provider,
    languages, translate, cacheDir,
    usage: createUsage({
      file: path.join(cacheDir, 'usage.json'),
      limits: { speech: limit('VOICE_MONTHLY_SPEECH_CHARS', 500000), translate: limit('VOICE_MONTHLY_TRANSLATE_CHARS', 450000) },
    }),
  });
  const port = Number(env.VOICE_PORT || 3001);
  server.on('error', (e) => { console.error('[voice]', e.message); process.exit(1); });
  server.listen(port, '127.0.0.1', () => console.log(
    `[voice] ready on http://127.0.0.1:${port} (voice: ${name}, translation: ${translate ? 'on' : 'off'}, audio: ${provider.extension}, languages: ${languages.join(' ')})`));
}

main().catch((e) => {
  console.error('[voice]', e.message);
  process.exit(1);
});
