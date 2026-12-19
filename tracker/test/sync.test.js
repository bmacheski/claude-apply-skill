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

// Emails one minute apart, oldest first; the sync's real Gmail messages have getId().
function mails(n, from = 0) {
  return Array.from({ length: n }, (_, i) => ({
    getId: () => 'm' + (from + i),
    getDate: () => new Date(Date.UTC(2026, 11, 4, 9, from + i)),
  }));
}
const sec = (m) => Math.floor(m.getDate().getTime() / 1000);

// Runs handleNewMail with a clock that runs out after `budget` emails; returns which emails were handled.
function run(gs, messages, budget) {
  const handled = [];
  let left = budget;
  gs.outOfTime = () => left <= 0;
  gs.handleMessage = (_, m) => { handled.push(m.getId()); left--; };
  const finished = gs.handleNewMail({}, messages, 999);
  return { handled, finished };
}

test('a run with time to spare handles every email and moves LAST_SYNC to its start', () => {
  const props = { SYNC_DONE: '{"old":1}' };
  const gs = loadScript(props);
  const r = run(gs, mails(3), 10);
  assert.deepEqual(r.handled, ['m0', 'm1', 'm2']);
  assert.equal(r.finished, true);
  assert.equal(props.LAST_SYNC, '999');
  assert.equal('SYNC_DONE' in props, false);
});

test('a run that runs out of time saves how far it got, and the next run neither repeats nor skips an email', () => {
  const props = { LAST_SYNC: '100' };
  const all = mails(5);
  const first = run(loadScript(props), all, 2);
  assert.deepEqual(first.handled, ['m0', 'm1']);
  assert.equal(first.finished, false);
  assert.equal(props.LAST_SYNC, String(sec(all[1]) - 1));
  // The next run's search starts at LAST_SYNC, so it sees m1 again (and m0 too if it shares the second).
  const again = all.filter((m) => sec(m) >= Number(props.LAST_SYNC));
  const second = run(loadScript(props), again, 10);
  assert.deepEqual(second.handled, ['m2', 'm3', 'm4']);
  assert.equal(second.finished, true);
  assert.equal('SYNC_DONE' in props, false);
});

test('emails sharing the second the run stopped in are kept as done', () => {
  const props = {};
  const same = new Date(Date.UTC(2026, 11, 4, 9, 0));
  const all = ['a', 'b', 'c'].map((id) => ({ getId: () => id, getDate: () => same }));
  run(loadScript(props), all, 2);
  assert.deepEqual(Object.keys(JSON.parse(props.SYNC_DONE)), ['a', 'b']);
  assert.deepEqual(run(loadScript(props), all, 10).handled, ['c']);
});

test('a run out of time before any email keeps LAST_SYNC as it was', () => {
  const props = { LAST_SYNC: '100' };
  const r = run(loadScript(props), mails(2), 0);
  assert.deepEqual(r.handled, []);
  assert.equal(props.LAST_SYNC, '100');
});

test('outside a sync run, outOfTime is always false', () => {
  assert.equal(loadScript().outOfTime(), false);
});
