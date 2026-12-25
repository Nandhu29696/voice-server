'use strict';
const fs = require('node:fs');
const path = require('node:path');

/* Counts characters sent to paid services each calendar month (UTC), kept on
   disk so a restart does not reset the spending guard. */
function createUsage({ file, limits, now = Date.now }) {
  const month = () => new Date(now()).toISOString().slice(0, 7);
  let state = { month: month() };
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }

  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state));
  };

  return {
    /** Call before spending. Failed calls still count unless refunded. */
    spend(kind, chars) {
      if (state.month !== month()) state = { month: month() };
      const total = (state[kind] || 0) + chars;
      if (total > limits[kind]) throw Object.assign(new Error(`monthly ${kind} limit reached`), { code: 'limit_reached' });
      state[kind] = total;
      save();
    },
    refund(kind, chars) {
      state[kind] = Math.max(0, (state[kind] || 0) - chars);
      save();
    },
  };
}

module.exports = { createUsage };
