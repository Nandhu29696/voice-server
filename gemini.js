'use strict';
/* Shared by the Gemini voice and the Gemini translator. */
const API = 'https://generativelanguage.googleapis.com/v1beta';

function createGemini({ apiKey, fetchFn = fetch, log = console.error }) {
  if (!apiKey) throw new Error('GEMINI_API_KEY is missing from voice-server/.env');

  async function call(path, { body, timeout = 30 * 1000 } = {}) {
    const res = await fetchFn(`${API}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': apiKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message = (data?.error?.message || 'no details').split('\n')[0];
      throw Object.assign(new Error(`HTTP ${res.status}: ${message}`), { busy: res.status === 429 });
    }
    return data;
  }

  /** Try each model in turn; read(parts, isLast) pulls the result out or throws. */
  async function generate(models, body, read, timeout) {
    let last;
    for (const model of models) {
      try {
        const data = await call(`models/${encodeURIComponent(model)}:generateContent`, { body, timeout });
        const candidate = data.candidates?.[0];
        /* A cut-off or blocked reply must never be saved and replayed. */
        if (candidate?.finishReason !== 'STOP') {
          throw new Error(`stopped early (${candidate?.finishReason || data.promptFeedback?.blockReason || 'no reply'})`);
        }
        return read(candidate.content?.parts || [], model === models.at(-1));
      } catch (e) {
        last = Object.assign(new Error(`Gemini ${model} ${e.message}`), { busy: e.busy });
        log('[voice]', last.message);
      }
    }
    throw last;
  }

  return { call, generate };
}

module.exports = { createGemini };
