'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');

/* voice-server/.env is the only settings file. bodhika/Lib/Voice.php reads
   VOICE_ENABLED and VOICE_SIGNING_SECRET from it too, so there is one copy. */
function loadVoiceEnv(file = path.join(__dirname, '.env')) {
  const values = { ...(fs.existsSync(file) ? parseEnv(fs.readFileSync(file, 'utf8')) : {}), ...process.env };
  return Object.fromEntries(Object.entries(values).filter(([k]) => /^(VOICE|GEMINI)_/.test(k)));
}

const list = (value) => (value || '').split(',').map((s) => s.trim()).filter(Boolean);
const isOff = (value) => ['off', 'false', '0', 'no'].includes((value || '').trim().toLowerCase());

module.exports = { loadVoiceEnv, list, isOff };
