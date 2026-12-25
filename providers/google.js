'use strict';
const { callGoogle } = require('../google');
const LANGUAGES = require('../languages');

const API = 'https://texttospeech.googleapis.com/v1';
const MAX_BYTES = 4500;        // Google accepts 5000 bytes; Indian scripts use 3 per letter
const VOICES_PER_LANGUAGE = 4;

/** Cut between sentences, or between words when one sentence is too long. */
function splitBytes(text, max = MAX_BYTES) {
  const size = (s) => Buffer.byteLength(s, 'utf8');
  const out = [];
  let cur = '';
  const add = (part) => {
    if (cur && size(cur) + 1 + size(part) > max) { out.push(cur); cur = ''; }
    cur += (cur ? ' ' : '') + part;
  };
  for (const sentence of text.split(/(?<=[.!?:;।])\s+/u)) {
    if (size(sentence) <= max) { add(sentence); continue; }
    for (const word of sentence.split(/\s+/)) {
      if (size(word) <= max) { add(word); continue; }
      let part = '';
      for (const ch of word) {
        if (size(part) + size(ch) > max) { add(part); part = ''; }
        part += ch;
      }
      add(part);
    }
  }
  if (cur) out.push(cur);
  return out;
}

function createGoogle({ apiKey, types = ['Wavenet', 'Standard'], fetchFn }) {
  if (!apiKey) throw new Error('VOICE_GOOGLE_API_KEY is missing from voice-server/.env');

  /* Google's own list, so new or retired voices need no code change. */
  async function voices(codes) {
    const { voices: all = [] } = await callGoogle(`${API}/voices`, { apiKey, fetchFn });
    const out = {};
    for (const code of codes) {
      const { locale } = LANGUAGES[code];
      const mine = all.filter((v) => v.languageCodes?.includes(locale));
      const type = types.find((t) => mine.some((v) => v.name.includes(`-${t}-`)));
      if (!type) continue;
      const count = {};
      out[code] = mine.filter((v) => v.name.includes(`-${type}-`))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, VOICES_PER_LANGUAGE)
        .map((v) => {
          const g = v.ssmlGender === 'MALE' ? 'Male' : v.ssmlGender === 'FEMALE' ? 'Female' : 'Voice';
          count[g] = (count[g] || 0) + 1;
          return { id: v.name, label: `${g} ${count[g]}` };
        });
    }
    return out;
  }

  async function synthesize({ text, lang, voice }) {
    const parts = [];
    for (const piece of splitBytes(text)) {
      const data = await callGoogle(`${API}/text:synthesize`, {
        apiKey, fetchFn,
        body: { input: { text: piece }, voice: { languageCode: LANGUAGES[lang].locale, name: voice }, audioConfig: { audioEncoding: 'MP3' } },
      });
      if (!data.audioContent) throw new Error('Google returned no audio');
      parts.push(Buffer.from(data.audioContent, 'base64'));
    }
    return Buffer.concat(parts);   // MP3 pieces play back to back
  }

  return { id: 'google', paid: true, contentType: 'audio/mpeg', extension: 'mp3', voices, synthesize };
}

module.exports = { createGoogle, splitBytes };
