'use strict';
const { run } = require('./providers/run');

/** Is a usable ffmpeg installed? */
const hasFfmpeg = (ffmpeg) => run(ffmpeg, ['-version'], { timeout: 10 * 1000 }).then(() => true, () => false);

/** Speech at 48 kbit/s mono: about an eighth of the WAV size, still clear. */
const toMp3 = (ffmpeg, wav) => run(ffmpeg, [
  '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
  '-ac', '1', '-ar', '24000', '-c:a', 'libmp3lame', '-b:a', '48k',
  '-write_xing', '0', '-id3v2_version', '0', '-f', 'mp3', 'pipe:1',
], { input: wav });

/** Same voice, MP3 output. Providers that already send MP3 are left alone. */
function withMp3(provider, ffmpeg) {
  if (provider.extension !== 'wav') return provider;
  const compress = (wav) => toMp3(ffmpeg, wav);
  return {
    ...provider, contentType: 'audio/mpeg', extension: 'mp3', compress,
    synthesize: async (o) => compress(await provider.synthesize(o)),
  };
}

module.exports = { hasFfmpeg, withMp3 };
