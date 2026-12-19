// Small shared helpers in Main.gs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript } = require('./harness');

test('escapeRe makes a string match only itself inside a RegExp', () => {
  const gs = loadScript();
  const s = 'C++ (a.b) $5 [x]? ^y|z\\';
  const re = new RegExp('^' + gs.escapeRe(s) + '$');
  assert.ok(re.test(s));
  assert.ok(!re.test('CC (aXb) $5 [x]? ^y|z\\'));
});
