'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const LANGUAGES = require('./languages');

const MAX_BODY_BYTES = 16 * 1024;
const MAX_TEXT_CHARS = 2000;            // Lib/Voice.php sends pieces of at most 1500
const RATE_LIMIT = 60;                  // requests per student...
const RATE_WINDOW_MS = 60 * 1000;       // ...per minute
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/* Must match Voice::sign() in bodhika/Lib/Voice.php. */
function sign(secret, { exp, uid, lang, translate, text }) {
  return crypto.createHmac('sha256', secret).update(`v2\n${exp}\n${uid}\n${lang}\n${translate ? 1 : 0}\n${text}`, 'utf8').digest('hex');
}

function isValidRequest(b) {
  return b !== null && typeof b === 'object'
    && Number.isSafeInteger(b.exp) && Number.isSafeInteger(b.uid)
    && typeof b.lang === 'string' && /^[a-z]{2}$/.test(b.lang)
    && typeof b.translate === 'boolean'
    && (b.to === undefined || (typeof b.to === 'string' && /^[a-z]{2}$/.test(b.to)))
    && (b.voice === undefined || (typeof b.voice === 'string' && b.voice.length <= 100))
    && typeof b.text === 'string' && b.text.trim() !== '' && b.text.length <= MAX_TEXT_CHARS
    && typeof b.sig === 'string' && /^[0-9a-f]{64}$/.test(b.sig);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size <= MAX_BODY_BYTES) chunks.push(c);   // keep draining so the 413 can be sent
    });
    req.on('end', () => (size > MAX_BODY_BYTES
      ? reject(Object.assign(new Error('too large'), { status: 413 }))
      : resolve(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

/**
 * provider:  { id, paid, contentType, extension,
 *              voices(codes) -> Promise<{ code: [{ id, label }] }>,
 *              synthesize({ text, lang, voice }) -> Promise<Buffer> }
 * translate: null, or (text, from, to) -> Promise<string>
 *
 * The signature covers the question text, its language and whether this exam
 * allows translation. The student chooses
 * the target language and voice, so those are checked against options() instead.
 */
function createServer({ secret, provider, languages, translate = null, usage, cacheDir, now = Date.now, log = console.error }) {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('VOICE_SIGNING_SECRET must be at least 32 characters.');
  }

  const inFlight = new Map();   // cache file -> Promise, so a class starting together pays once
  const hits = new Map();       // uid -> { start, count }

  function rateLimited(uid) {
    const t = now();
    if (hits.size > 5000) {
      for (const [k, h] of hits) if (t - h.start >= RATE_WINDOW_MS) hits.delete(k);
    }
    const h = hits.get(uid);
    if (!h || t - h.start >= RATE_WINDOW_MS) { hits.set(uid, { start: t, count: 1 }); return false; }
    h.count += 1;
    return h.count > RATE_LIMIT;
  }

  let optionsPromise = null;
  let optionsAt = 0;
  /* What students can pick. Refreshed daily; a failure is retried on the next request. */
  function options() {
    if (!optionsPromise || now() - optionsAt > 24 * 60 * 60 * 1000) {
      optionsAt = now();
      const p = provider.voices(languages).then((voices) => ({
        translate: translate !== null,
        languages: languages.filter((c) => voices[c]?.length).map((c) => ({ code: c, name: LANGUAGES[c].name, voices: voices[c] })),
      }));
      optionsPromise = p;
      p.catch(() => { if (optionsPromise === p) optionsPromise = null; });
    }
    return optionsPromise;
  }

  const keyOf = (parts) => crypto.createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex');
  const fileOf = (extension, parts) => path.join(cacheDir, `${keyOf(parts)}.${extension}`);
  const readSaved = (file) => fs.readFile(file).catch((e) => { if (e.code !== 'ENOENT') throw e; return null; });

  /* Pay for a call. Google being busy costs nothing, so it is not counted. */
  async function paid(kind, text, call) {
    const chars = [...text].length;
    usage?.spend(kind, chars);
    try { return await call(); } catch (e) { if (e.busy) usage?.refund(kind, chars); throw e; }
  }

  /* Read a saved result, or make it once even when many students ask together. */
  async function cached(extension, parts, make) {
    const file = fileOf(extension, parts);
    const saved = await readSaved(file);
    if (saved) return saved;

    if (!inFlight.has(file)) {
      inFlight.set(file, (async () => {
        const data = Buffer.from(await make());
        if (!data.length) throw new Error('empty result');
        try {
          await fs.mkdir(cacheDir, { recursive: true });
          const tmp = `${file}.${crypto.randomUUID()}.tmp`;
          await fs.writeFile(tmp, data);
          await fs.rename(tmp, file);     // never leave a half-written file behind
        } catch (e) { log('[voice] could not save result:', e.message); }
        return data;
      })().finally(() => inFlight.delete(file)));
    }
    return inFlight.get(file);
  }

  async function getAudio(text, from, to, voice) {
    if (from !== to) {
      text = (await cached('txt', ['translate', from, to, text], () => paid('translate', text, () => translate(text, from, to)))).toString('utf8');
    }
    const parts = [provider.id, voice, to, text];
    return cached(provider.extension, parts, async () => {
      const wav = provider.compress && await readSaved(fileOf('wav', parts));   // saved before compression was on
      if (wav) return provider.compress(wav);
      const make = () => provider.synthesize({ text, lang: to, voice });
      return provider.paid ? paid('speech', text, make) : make();
    });
  }

  async function isSaved(text, from, to, voice) {
    if (from !== to) {
      const translated = await readSaved(fileOf('txt', ['translate', from, to, text]));
      if (!translated) return false;
      text = translated.toString('utf8');
    }
    const parts = [provider.id, voice, to, text];
    return !!(await readSaved(fileOf(provider.extension, parts)) || (provider.compress && await readSaved(fileOf('wav', parts))));
  }

  return http.createServer(async (req, res) => {
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, {
        'Content-Type': type,
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(body);
    };
    const fail = (status, error) => send(status, JSON.stringify({ ok: false, error }));

    /* Live: nginx serves this under the site's own address, so CORS is unused.
       Local: PHP and Node are on different ports. */
    const origin = req.headers.origin || '';
    if (LOCAL_ORIGIN.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Vary', 'Origin');
    }

    try {
      const url = (req.url || '').split('?')[0];
      if (url === '/voice/health' && req.method === 'GET') {
        return send(200, JSON.stringify({ ok: true, provider: provider.id }));
      }
      if (url === '/voice/options' && req.method === 'GET') return send(200, JSON.stringify(await options()));
      if (url !== '/voice/speak') return fail(404, 'not_found');
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      if (req.method !== 'POST') return fail(405, 'method');

      let body;
      const raw = await readBody(req);
      try { body = JSON.parse(raw); } catch { return fail(400, 'bad_json'); }
      if (!isValidRequest(body)) return fail(400, 'bad_request');

      const expected = Buffer.from(sign(secret, body), 'hex');
      if (!crypto.timingSafeEqual(expected, Buffer.from(body.sig, 'hex'))) return fail(403, 'bad_signature');
      if (body.exp * 1000 < now()) return fail(403, 'expired');
      /* uid 0 is bodhika/tools/voice-prerecord.php. It is signed, so students can't claim it. */
      if (body.uid !== 0 && rateLimited(body.uid)) return fail(429, 'slow_down');


      const opts = await options();
      const to = body.to || body.lang;
      const target = opts.languages.find((l) => l.code === to);
      if (!target || (to !== body.lang && !(opts.translate && body.translate))) return fail(400, 'language_unavailable');
      const voice = body.voice || target.voices[0].id;
      if (!target.voices.some((v) => v.id === voice)) return fail(400, 'voice_unavailable');

      if (body.check === true) return send(200, JSON.stringify({ ok: true, saved: await isSaved(body.text, body.lang, to, voice) }));
      return send(200, await getAudio(body.text, body.lang, to, voice), provider.contentType);
    } catch (e) {
      if (e.status === 413) return fail(413, 'too_large');
      log('[voice]', e.message);
      if (e.busy) return fail(429, 'busy');   // the page asks the student to try again
      if (e.code === 'limit_reached') return fail(503, 'limit_reached');
      return res.headersSent ? res.destroy() : fail(503, 'voice_unavailable');
    }
  });
}

module.exports = { createServer, sign };
