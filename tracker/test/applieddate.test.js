// A new row for an update (a rejection, an interview) gets its Date Applied from the original application email,
// found with the Jobs label; a Date Applied typed by hand moves its row into place. All names are made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, FakeSheet, message, typeIn } = require('./harness');

const REJECTED_AT = new Date(2026, 11, 11, 10, 0);
const rejection = (company = 'Quillmark') => ({
  from: 'no-reply@us.greenhouse-mail.io',
  subject: `Important information about your application to ${company}`,
  body: `Hi Sam,\n\nThank you for your interest in ${company}. After careful review, we have decided not to move forward with your application for the Data Platform Engineer role.`,
  date: REJECTED_AT,
});
const confirmation = (company, date, extra = '') => ({
  from: 'no-reply@us.greenhouse-mail.io',
  subject: `Thank you for applying to ${company}!`,
  body: `Hi Sam, thanks for applying to our Data Platform Engineer position here at ${company}. ${extra}`,
  date,
});

// A Gmail stand-in: search() records the query and returns each email as a one-message thread.
function fakeGmail(emails) {
  const queries = [];
  return {
    queries,
    search(q) { queries.push(q); return emails.map((e) => ({ getMessages: () => [message(e)] })); },
  };
}

function run(rows, gmail, emails) {
  const gs = loadScript();
  if (gmail) gs.GmailApp = gmail;
  const sheet = new FakeSheet(rows);
  gs.loadColumns(sheet);
  for (const e of emails) gs.handleMessage(sheet, message(e));
  return { gs, sheet };
}
const day = (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
const EXISTING = [
  ['11/1/2026', 'Brightpath Youth', 'Automation Volunteer', 'Applied', 'https://x'],
  ['12/1/2026', 'Northwind Labs', 'Systems Integrator', 'Applied', 'https://y'],
];

test('a rejection for a job not in the sheet takes Date Applied from its application email and sorts into place', () => {
  const gmail = fakeGmail([confirmation('Quillmark', new Date(2026, 10, 6, 9, 15))]);
  const { sheet } = run(EXISTING, gmail, [rejection()]);
  const rows = sheet.rows();
  assert.deepEqual(rows.map((r) => r.Company), ['Brightpath Youth', 'Quillmark', 'Northwind Labs']);
  const row = rows[1];
  assert.equal(day(new Date(row['Date Applied'])), '11/6/2026');
  assert.equal(row.Status, 'Rejected');
  assert.match(row['Last Change'], /Date Applied from the application email of 11\/6\/2026/);
});

test('the search reads only the Jobs label, never Spam, for the company as one quoted phrase', () => {
  const gmail = fakeGmail([]);
  run([], gmail, [rejection('Quillmark')]);
  assert.equal(gmail.queries.length, 1);
  const q = gmail.queries[0];
  assert.match(q, /^label:Jobs -in:spam "Quillmark" after:\d{4}\/\d+\/\d+ before:\d{4}\/\d+\/\d+$/);
});

test('no application email: Date Applied is the rejection date, and Last Change says so', () => {
  const { sheet } = run([], fakeGmail([]), [rejection()]);
  const [row] = sheet.rows();
  assert.equal(day(new Date(row['Date Applied'])), '12/11/2026');
  assert.match(row['Last Change'], /Date Applied is this email's date: no application email found/);
});

test('only an earlier confirmation that names the company, within the lookback, counts; the earliest wins', () => {
  const gmail = fakeGmail([
    confirmation('Quillmark', new Date(2026, 3, 2)),                     // an earlier job search: too old
    confirmation('Brambleton', new Date(2026, 10, 1)),                   // another company
    { ...rejection(), date: new Date(2026, 10, 2) },                     // a rejection, not a confirmation
    confirmation('Quillmark', new Date(2026, 11, 12)),                   // after the rejection
    confirmation('Quillmark', new Date(2026, 10, 20)),
    confirmation('Quillmark', new Date(2026, 10, 9)),                    // the earliest that counts
  ]);
  const { sheet } = run([], gmail, [rejection()]);
  assert.equal(day(new Date(sheet.rows()[0]['Date Applied'])), '11/9/2026');
});

test('a name only matches whole: "Quillmark" is not found inside "Quillmarket"', () => {
  const { sheet } = run([], fakeGmail([confirmation('Quillmarket', new Date(2026, 10, 9))]), [rejection()]);
  assert.equal(day(new Date(sheet.rows()[0]['Date Applied'])), '12/11/2026');
});

test('quotes in a company name cannot break out of the search phrase', () => {
  const gmail = fakeGmail([]);
  run([], gmail, [rejection('Quill" OR label:Private "x')]);
  assert.ok(gmail.queries.length >= 1, 'a search ran');
  for (const q of gmail.queries) assert.equal((q.match(/"/g) || []).length, 2, q);
});

test('an application confirmation for a new company uses its own date, with no search', () => {
  const gmail = fakeGmail([confirmation('Quillmark', new Date(2026, 10, 1))]);
  const { sheet } = run([], gmail, [confirmation('Quillmark', REJECTED_AT)]);
  assert.equal(gmail.queries.length, 0);
  const [row] = sheet.rows();
  assert.equal(row.Status, 'Applied');
  assert.equal(day(new Date(row['Date Applied'])), '12/11/2026');
  assert.doesNotMatch(row['Last Change'], /Date Applied/);
});

test('if the search fails, the row is still added with the rejection date', () => {
  const broken = { search() { throw new Error('Gmail unavailable'); } };
  const { sheet } = run([], broken, [rejection()]);
  const [row] = sheet.rows();
  assert.equal(row.Company, 'Quillmark');
  assert.equal(day(new Date(row['Date Applied'])), '12/11/2026');
});

test('typing a Date Applied moves the row into place; editing another column does not re-sort', () => {
  const { gs, sheet } = run([
    ['11/1/2026', 'Brightpath Youth', 'Automation Volunteer', 'Applied', 'https://x'],
    ['12/1/2026', 'Northwind Labs', 'Systems Integrator', 'Applied', 'https://y'],
    ['12/11/2026', 'Quillmark', 'Data Platform Engineer', 'Rejected', 'NA'],
  ], null, []);
  const col = gs.COL['Date Applied'];
  typeIn(gs, sheet, 4, gs.COL['Role'], 'Data Platform Engineer II');
  assert.deepEqual(sheet.rows().map((r) => r.Company), ['Brightpath Youth', 'Northwind Labs', 'Quillmark']);
  typeIn(gs, sheet, 4, col, '11/6/2026');
  assert.deepEqual(sheet.rows().map((r) => r.Company), ['Brightpath Youth', 'Quillmark', 'Northwind Labs']);
});

// ---------- rows corrected after they were added ----------

const APPLIED_ON = new Date(2026, 10, 6, 9, 15);
// A row added as Applied from an email that was really a rejection, before anything corrects it.
function misread(emails, { rows = EXISTING, role = 'Data Platform Engineer' } = {}) {
  const gmail = fakeGmail(emails);
  const { gs, sheet } = run(rows, gmail, [{ ...confirmation('Quillmark', REJECTED_AT), body: `Thank you for applying to our ${role} position at Quillmark.` }]);
  const at = () => sheet.rows().findIndex((r) => r.Company === 'Quillmark' && r.Role === role) + 2;
  const set = (field, v) => sheet.getRange(at(), gs.COL[field]).setValue(v);
  const date = () => day(new Date(sheet.rows()[at() - 2]['Date Applied']));
  return { gs, sheet, gmail, at, set, date };
}

test('a confirmation corrected to Rejected gets its Date Applied at the next sync, once, and sorts into place', () => {
  const t = misread([confirmation('Quillmark', APPLIED_ON)]);
  assert.equal(t.gs.fixAppliedDates(t.sheet), 0, 'nothing to do while it is Applied');
  assert.equal(t.gmail.queries.length, 0);
  t.set('Status', 'Rejected');
  assert.equal(t.gs.fixAppliedDates(t.sheet), 1);
  assert.equal(t.date(), '11/6/2026');
  assert.deepEqual(t.sheet.rows().map((r) => r.Company), ['Brightpath Youth', 'Quillmark', 'Northwind Labs']);
  const log = t.sheet.getParent().getSheetByName('Activity').data[1];
  assert.equal(log[3], 'Date Applied: 12/11/2026 → 11/6/2026');
  assert.equal(t.gs.fixAppliedDates(t.sheet), 0);
  assert.equal(t.gmail.queries.length, 1);
});

test('a company filled in later triggers the lookup', () => {
  const gmail = fakeGmail([confirmation('Quillmark', APPLIED_ON)]);
  const { gs, sheet } = run([], gmail, [{ ...rejection(), subject: 'Update on your application',
    body: 'Unfortunately, we will not be moving forward with your application.' }]);
  assert.equal(gmail.queries.length, 0);
  assert.equal(gs.fixAppliedDates(sheet), 0, 'an address is not a company');
  sheet.getRange(2, gs.COL['Company']).setValue('Quillmark');
  assert.equal(gs.fixAppliedDates(sheet), 1);
  assert.equal(day(new Date(sheet.rows()[0]['Date Applied'])), '11/6/2026');
});

test('a Date Applied typed by hand is never replaced', () => {
  const t = misread([confirmation('Quillmark', APPLIED_ON)]);
  t.set('Date Applied', '11/20/2026');
  t.set('Status', 'Rejected');
  assert.equal(t.gs.fixAppliedDates(t.sheet), 0);
  assert.equal(t.date(), '11/20/2026');
  assert.equal(t.gmail.queries.length, 0);
});

test('an earlier application to the same company for another role does not set the date', () => {
  const t = misread([confirmation('Quillmark', APPLIED_ON)], { role: 'Support Analyst' });
  t.set('Status', 'Rejected');
  assert.equal(t.gs.fixAppliedDates(t.sheet), 0);
  assert.equal(t.date(), '12/11/2026');
});

test('a confirmation that names no role counts only when the company has one row', () => {
  const vague = { ...confirmation('Quillmark', APPLIED_ON), body: 'We received your application.' };
  const one = misread([vague]);
  one.set('Status', 'Rejected');
  assert.equal(one.gs.fixAppliedDates(one.sheet), 1);
  const two = misread([vague]);
  two.sheet.appendRow(['11/6/2026', 'Quillmark', 'Support Analyst', 'Applied', 'https://z']);
  two.set('Status', 'Rejected');
  assert.equal(two.gs.fixAppliedDates(two.sheet), 0);
  assert.equal(two.date(), '12/11/2026');
});

test('nothing found is searched once per company; a failed search is tried again', () => {
  const t = misread([]);
  t.set('Status', 'Rejected');
  t.gs.GmailApp = { search() { throw new Error('Gmail unavailable'); } };
  assert.equal(t.gs.fixAppliedDates(t.sheet), 0);
  t.gs.GmailApp = t.gmail;
  t.gs.fixAppliedDates(t.sheet);
  t.gs.fixAppliedDates(t.sheet);
  assert.equal(t.gmail.queries.length, 1);
  assert.equal(t.date(), '12/11/2026');
});
