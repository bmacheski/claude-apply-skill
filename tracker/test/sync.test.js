// syncEmails(): one run at a time, and no new mail skipped because a search came back full. All names are made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript } = require('./harness');

// A weekday, whatever day the tests run.
function weekday(gs) { gs.Date = class extends Date { getDay() { return 3; } }; }

test('a run that finds another run holding the lock does nothing', () => {
  const gs = loadScript();
  weekday(gs);
  let ran = 0;
  gs.syncLocked = () => { ran++; };
  gs.lockState.held = true;
  gs.syncEmails();
  assert.equal(ran, 0);
  assert.equal(gs.lockState.held, true, 'the other run keeps its lock');
});

test('a run takes the lock and gives it back, even when it fails', () => {
  const gs = loadScript();
  weekday(gs);
  gs.syncLocked = () => { assert.equal(gs.lockState.held, true); throw new Error('boom'); };
  assert.throws(() => gs.syncEmails(), /boom/);
  assert.equal(gs.lockState.held, false);
  assert.equal(gs.lockState.released, 1);
});

test('weekend runs return before taking the lock', () => {
  const gs = loadScript();
  gs.Date = class extends Date { getDay() { return 6; } };
  gs.syncLocked = () => { throw new Error('should not run'); };
  gs.syncEmails();
  assert.equal(gs.lockState.released, 0);
});

// Gmail stand-in with n matching threads, newest first, served a page at a time.
function pagedGmail(n) {
  const threads = Array.from({ length: n }, (_, i) => ({ id: 't' + i }));
  const calls = [];
  return { calls, search(q, start, max) { calls.push([start, max]); return threads.slice(start, start + max); } };
}

test('searchAll reads every page, so the oldest new mail is not dropped', () => {
  const gs = loadScript();
  gs.GmailApp = pagedGmail(250);
  const got = gs.searchAll('label:Jobs');
  assert.equal(got.length, 250);
  assert.equal(got[249].id, 't249');
  assert.deepEqual(gmailStarts(gs), [0, 100, 200]);
});

test('searchAll stops after one call when the first page is not full', () => {
  const gs = loadScript();
  gs.GmailApp = pagedGmail(3);
  assert.equal(gs.searchAll('label:Jobs').length, 3);
  assert.equal(gs.GmailApp.calls.length, 1);
});

test('searchAll stops at its limit and says so', () => {
  const logs = [];
  const gs = loadScript();
  gs.Logger = { log: (m) => logs.push(m) };
  gs.GmailApp = pagedGmail(5000);
  assert.equal(gs.searchAll('label:Jobs').length, gs.SEARCH_MAX);
  assert.ok(logs.some((m) => /stopped at/.test(m)));
});

function gmailStarts(gs) { return gs.GmailApp.calls.map((c) => c[0]); }
