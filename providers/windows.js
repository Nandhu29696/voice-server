'use strict';
/* For a developer's PC: the voices installed in Windows. Free and offline. */
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { run } = require('./run');

const LIST = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.GetInstalledVoices() | Where-Object Enabled | ForEach-Object { $_.VoiceInfo.Culture.Name + '|' + $_.VoiceInfo.Name }
`;
const SPEAK = `
$ErrorActionPreference = 'Stop'
$reader = New-Object IO.StreamReader([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$text = $reader.ReadToEnd()
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.SelectVoice($env:VOICE_TTS_NAME)
$s.SetOutputToWaveFile($env:VOICE_TTS_OUT)
$s.Speak($text)
$s.Dispose()
`;

function powershell(script, options) {
  if (process.platform !== 'win32') return Promise.reject(new Error('the "windows" voice only works on Windows'));
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], options);
}

async function voices(codes) {
  const out = {};
  for (const line of (await powershell(LIST)).toString('utf8').split(/\r?\n/)) {
    const [culture, name] = line.split('|');
    const code = (culture || '').slice(0, 2);
    if (name && codes.includes(code)) (out[code] ||= []).push({ id: name, label: name.replace(/^Microsoft | Desktop$/g, '') });
  }
  return out;
}

async function synthesize({ text, voice }) {
  const out = path.join(os.tmpdir(), `bodhika-voice-${crypto.randomUUID()}.wav`);
  try {
    await powershell(SPEAK, { input: text, env: { VOICE_TTS_OUT: out, VOICE_TTS_NAME: voice } });
    return await fs.readFile(out);
  } finally {
    await fs.rm(out, { force: true });
  }
}

module.exports = { id: 'windows', contentType: 'audio/wav', extension: 'wav', voices, synthesize };
