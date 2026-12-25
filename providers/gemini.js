'use strict';
const LANGUAGES = require('../languages');

const PER_GENDER = 2;
const TIMEOUT_MS = 40 * 1000;   // two tries still fit in nginx's 90 seconds

function createGeminiVoice({ gemini, models }) {
  /* Google's own list of native speakers for each locale. */
  async function voices(codes) {
    const found = await Promise.all(codes.map(async (code) => {
      const { locale } = LANGUAGES[code];
      const { voices: all = [] } = await gemini.call(`voices?pageSize=1000&language_code=${locale}`);
      const isTutor = (v) => /tutor/i.test(v.persona || '');
      const mine = all.filter((v) => v.language_code === locale)
        .sort((a, b) => isTutor(b) - isTutor(a) || a.id.localeCompare(b.id, 'en', { numeric: true }));
      const pick = (gender, label) => mine.filter((v) => v.gender === gender).slice(0, PER_GENDER)
        .map((v, i) => ({ id: v.id, label: `${label} ${i + 1}` }));
      return [code, [...pick('female', 'Female'), ...pick('male', 'Male')]];
    }));
    return Object.fromEntries(found);
  }

  function synthesize({ text, voice }) {
    return gemini.generate(models, {
      contents: [{ role: 'user', parts: [{ text }] }],   // read word for word by these models
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice } } },
    }, (parts) => {
      const audio = parts.find((p) => p.inlineData)?.inlineData;
      if (!audio?.data || !/^audio\/(x-)?wav/.test(audio.mimeType)) throw new Error(`sent no WAV audio (${audio?.mimeType || 'none'})`);
      return Buffer.from(audio.data, 'base64');
    }, TIMEOUT_MS);
  }

  return { id: `gemini:${models[0]}`, paid: true, contentType: 'audio/wav', extension: 'wav', voices, synthesize };
}

module.exports = { createGeminiVoice };
