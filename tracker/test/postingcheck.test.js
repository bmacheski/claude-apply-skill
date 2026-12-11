// checkPostings(): the Posting Check column shows when each link was checked and what was found.
// postingState is stubbed, so nothing is fetched.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, FakeSheet, HEADERS } = require('./harness');

function run(rows, states, { props = {}, headers } = {}) {
  const gs = loadScript(props);
  const sheet = new FakeSheet(rows, headers ? { headers } : undefined);
  gs.SpreadsheetApp.getActiveSpreadsheet = () => sheet.getParent();
  const fetched = [];
  gs.postingState = (url) => { fetched.push(url); return states[url] || 'live'; };
  gs.checkPostings();
  return { gs, sheet, fetched, props };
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
  assert.equal(b['Posting Check'], `${today()} → removed`);
  assert.equal(b.Status, 'Posting removed');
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
  assert.equal(sheet.data[1][headers.indexOf('Status')], 'Posting removed');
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
