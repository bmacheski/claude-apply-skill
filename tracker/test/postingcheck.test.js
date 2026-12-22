// checkPostings(): the Posting Check column shows when each link was checked and what was found.
// postingState is stubbed, so nothing is fetched.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, FakeSheet, HEADERS } = require('./harness');

function run(rows, states, { props = {}, headers, at } = {}) {
  const gs = loadScript(props);
  if (at) setClock(gs, at);
  const sheet = new FakeSheet(rows, headers ? { headers } : undefined);
  gs.SpreadsheetApp.getActiveSpreadsheet = () => sheet.getParent();
  const fetched = [];
  gs.postingState = (url) => {
    fetched.push(url);
    return states[url] === 'removed' ? gs.removed('page returned HTTP 410') : states[url] || 'live';
  };
  gs.checkPostings();
  return { gs, sheet, fetched, props };
}

// The script's clock, with the two date formats checkPostings asks for.
function setClock(gs, at) {
  const plain = gs.Utilities.formatDate;
  gs.postingNow = () => at;
  gs.Utilities.formatDate = (d, tz, format) => {
    const two = (n) => String(n).padStart(2, '0');
    if (format === 'H') return String(d.getHours());
    if (format === 'yyyy-MM-dd') return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
    return plain(d, tz, format);
  };
}
// Runs in December 2026 on the same script properties and the same row; answers[i] is what the site says then.
const LINK = 'https://a.com/1';
function runs(times, answers) {
  const props = {};
  let r = row(LINK);
  return times.map(([day, hour], i) => {
    const result = run([r], { [LINK]: answers[i] }, { props, at: new Date(2026, 11, day, hour, 5) });
    r = result.sheet.data[1].slice();
    return { fetched: result.fetched.length, ...result.sheet.rows()[0] };
  });
}

const row = (link, status = 'Applied') => ['11/1/2026', 'Acme', 'Data Analyst', status, link];
const today = () => { const d = new Date(); return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`; };

test('each checked link gets its time and result', () => {
  const { sheet } = run(
    [row('https://a.com/1'), row('https://b.com/2'), row('https://c.com/3')],
    { 'https://b.com/2': 'removed', 'https://c.com/3': 'unknown' },
  );
  const [a, b, c] = sheet.rows();
  assert.equal(a['Posting Check'], `${today()} → live`);
  assert.equal(b['Posting Check'], `${today()} → maybe removed: page returned HTTP 410 (not confirmed; checked again another day)`);
  assert.equal(b.Status, 'Applied');
  assert.match(c['Posting Check'], /^.+ → unknown \(blocked/);
  assert.equal(c.Status, 'Applied');
});

test('LinkedIn links say they are never checked, and are not fetched', () => {
  const { sheet, fetched } = run([row('https://www.linkedin.com/jobs/view/123')], {});
  assert.equal(fetched.length, 0);
  assert.equal(sheet.rows()[0]['Posting Check'], 'not checked (LinkedIn is never fetched)');
});

test('rows that are not Applied keep their last check', () => {
  const r = row('https://a.com/1', 'Rejected');
  r[HEADERS.indexOf('Posting Check')] = '11/20/2026 → live';
  const { sheet, fetched } = run([r], {});
  assert.equal(fetched.length, 0);
  assert.equal(sheet.rows()[0]['Posting Check'], '11/20/2026 → live');
});

test('the column only shows results: clearing it does not make a link due again', () => {
  const props = {};
  const first = run([row('https://a.com/1')], {}, { props });
  assert.equal(first.fetched.length, 1);
  const again = run([row('https://a.com/1')], {}, { props });  // fresh sheet, column blank
  assert.equal(again.fetched.length, 0);
});

test('a sheet without the column still works', () => {
  const headers = HEADERS.filter((h) => h !== 'Posting Check');
  const { sheet, fetched } = run([row('https://a.com/1')], { 'https://a.com/1': 'removed' }, { headers });
  assert.equal(fetched.length, 1);
  assert.equal(sheet.data[1][headers.indexOf('Status')], 'Applied');
  assert.equal(sheet.data[0].length, headers.length);
});

test('a row with only a Posted Salary still counts as added by /apply, not by the script', () => {
  const gs = loadScript();
  const at = (h) => HEADERS.indexOf(h);
  const blank = ['11/1/2026', 'Acme', 'Data Analyst', 'Applied', ''];
  const withPosted = [...blank]; withPosted[at('Posted Salary')] = "$90,000–$110,000/yr";
  const sheet = new FakeSheet([blank, withPosted]);
  gs.loadColumns(sheet);
  assert.equal(gs.scriptCreated(sheet, 2), true);
  assert.equal(gs.scriptCreated(sheet, 3), false);
});

test("a page with no job text shows can't tell and leaves the status alone", () => {
  const { sheet } = run([row('https://a.com/1')], { 'https://a.com/1': 'unreadable' });
  const [a] = sheet.rows();
  assert.match(a['Posting Check'], /^.+ → can't tell \(page loads but shows no job text; retried tomorrow\)$/);
  assert.equal(a.Status, 'Applied');
});

test('a second "removed" the next day, at another time of day, changes the status', () => {
  const [first, second] = runs([[8, 1], [9, 9]], ['removed', 'removed']);
  assert.equal(first.Status, 'Applied');
  assert.equal(second.Status, 'Posting removed');
  assert.equal(second['Posting Check'], '12/9/2026 → removed');
  assert.match(second['Last Change'], /posting check \(a\.com\): page returned HTTP 410 \(confirmed by a second check\)/);
});

test('the second check waits for a later day and a different time of day', () => {
  const seen = runs([[8, 1], [8, 13], [9, 1], [9, 8], [9, 9]], Array(5).fill('removed'));
  assert.deepEqual(seen.map((s) => s.fetched), [1, 0, 0, 0, 1]);
  assert.deepEqual(seen.map((s) => s.Status), ['Applied', 'Applied', 'Applied', 'Applied', 'Posting removed']);
});

test('time of day wraps around midnight', () => {
  const gs = loadScript();
  const first = { date: '2026-12-08', hour: 23 };
  assert.equal(gs.canConfirm(first, '2026-12-09', 1), false);
  assert.equal(gs.canConfirm(first, '2026-12-10', 7), true);
  assert.equal(gs.canConfirm(first, '2026-12-08', 7), false);
});

test('a job that comes back is live again, and a later "removed" starts over', () => {
  const [, back, later] = runs([[8, 1], [9, 9], [10, 18]], ['removed', 'live', 'removed']);
  assert.equal(back['Posting Check'], '12/9/2026 → live');
  assert.equal(later.Status, 'Applied');
  assert.match(later['Posting Check'], /maybe removed: /);
});

test('an unclear second check neither confirms nor clears the first', () => {
  const [, unclear, last] = runs([[8, 1], [9, 9], [10, 9]], ['removed', 'unknown', 'removed']);
  assert.equal(unclear.Status, 'Applied');
  assert.match(unclear['Posting Check'], /maybe removed, not confirmed: unknown/);
  assert.equal(last.Status, 'Posting removed');
});

test('the same link on two rows: one run never counts as two checks', () => {
  const props = {};
  const rows = () => [row(LINK), row(LINK)];
  const statuses = (r) => r.sheet.rows().map((x) => x.Status);
  assert.deepEqual(statuses(run(rows(), { [LINK]: 'removed' }, { props, at: new Date(2026, 11, 8, 1) })), ['Applied', 'Applied']);
  assert.deepEqual(statuses(run(rows(), { [LINK]: 'removed' }, { props, at: new Date(2026, 11, 9, 9) })), ['Posting removed', 'Posting removed']);
});

test('a row set back to Applied needs two checks again', () => {
  const props = {};
  const go = (day, hour) => run([row(LINK)], { [LINK]: 'removed' }, { props, at: new Date(2026, 11, day, hour) }).sheet.rows()[0].Status;
  assert.deepEqual([go(8, 1), go(9, 9), go(10, 18)], ['Applied', 'Posting removed', 'Applied']);
});
