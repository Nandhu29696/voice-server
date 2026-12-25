'use strict';
/* eSpeak NG: free, offline, many languages, robotic sound. Approach taken from
   github.com/Nandhu29696/text-to-speech-app. */
const fs = require('node:fs');
const { run } = require('./run');
const LANGUAGES = require('../languages');

const STYLES = [{ id: 'f2', label: 'Female 1' }, { id: 'f4', label: 'Female 2' }, { id: 'm3', label: 'Male 1' }, { id: 'm7', label: 'Male 2' }];

function createEspeak({ binary }) {
  const win = 'C:\\Program Files\\eSpeak NG\\espeak-ng.exe';
  const program = binary || (process.platform === 'win32' && fs.existsSync(win) ? win : 'espeak-ng');
  return {
    id: 'espeak', contentType: 'audio/wav', extension: 'wav',
    async voices(codes) {
      await run(program, ['--version']);   // fails clearly when not installed
      return Object.fromEntries(codes.map((c) => [c, STYLES]));
    },
    synthesize: ({ text, lang, voice }) => run(program, ['-v', `${LANGUAGES[lang].espeak}+${voice}`, '-s', '155', '--stdin', '--stdout'], { input: text }),
  };
}

module.exports = { createEspeak };
