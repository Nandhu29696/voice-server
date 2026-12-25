'use strict';
const { spawn } = require('node:child_process');

/** Run a program with text on stdin (never on the command line); resolves with stdout. */
function run(command, args, { input = '', env = {}, timeout = 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, ...env }, windowsHide: true, timeout });
    const out = [];
    let err = '';
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => { err += d; });
    child.stdin.on('error', () => {});   // reported through the exit code
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`${command} failed (${code}): ${err.slice(0, 300)}`))));
    child.stdin.end(input, 'utf8');
  });
}

module.exports = { run };
