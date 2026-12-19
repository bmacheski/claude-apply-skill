// The Activity tab: one line per status change, newest first, with what did it and why. Made-up names only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sync, typeIn, loadScript, FakeSheet } = require('./harness');

// The Activity tab's lines as objects, newest first.
function activity(sheet) {
  const tab = sheet.getParent().getSheetByName('Activity');
  if (!tab) return [];
  const [head, ...rows] = tab.data;
  assert.deepEqual(head, ['When', 'Company', 'Role', 'Change', 'By', 'Why', 'Email']);
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const APPLIED = ['12/1/2026', 'Ostrow Group', 'Data Analyst', 'Applied', 'https://ostrow.example/jobs/7'];
const REJECTION = {
  from: 'Ostrow Group Recruiting <jobs@ostrow.example>',
  subject: 'Your application to Ostrow Group',
  body: 'Unfortunately, we have decided to move forward with other candidates.',
};
const ACK = {
  from: 'Halvorsen Labs <no-reply@us.greenhouse-mail.io>',
  subject: 'Thank you for applying to Halvorsen Labs',
  body: "Thanks for applying to Halvorsen Labs! We've received your application for the Senior Frontend Engineer role.",
};

test('a rejection email logs who, what and why', () => {
  const { sheet } = sync([APPLIED], [REJECTION]);
  const [line] = activity(sheet);
  assert.equal(Object.prototype.toString.call(line.When), '[object Date]');
  assert.equal(line.Company, 'Ostrow Group');
  assert.equal(line.Role, 'Data Analyst');
  assert.equal(line.Change, 'Applied → Rejected');
  assert.equal(line.By, 'email');
  assert.match(line.Why, /^email .* from Ostrow Group Recruiting: "Your application to Ostrow Group"/);
});

test('a new row from email says so; the newest change is on top', () => {
  const { sheet } = sync([APPLIED], [ACK, REJECTION]);
  const lines = activity(sheet);
  assert.deepEqual(lines.map((l) => `${l.Company}: ${l.Change}`),
    ['Ostrow Group: Applied → Rejected', 'Halvorsen Labs: new row: Applied']);
});

test('the posting check and a Posting Link of NA are logged as the posting check', () => {
  const { sheet, gs } = sync([APPLIED], []);
  gs.markRemoved(sheet, 2, 'posting check (ostrow.example): page returned HTTP 404');
  const [line] = activity(sheet);
  assert.equal(line.Change, 'Applied → Posting removed');
  assert.equal(line.By, 'posting check');
  assert.equal(gs.whoDid('Posting Link set to NA'), 'posting check');
  assert.equal(gs.whoDid('Claude review (checked by script) of email 12/3/2026 "Update"'), 'Claude review');
  assert.equal(gs.whoDid('Claude: restored, posting still live'), 'Claude');
});

test('a status you change by hand is logged by you, with what it was', () => {
  const { sheet, gs } = sync([APPLIED], []);
  typeIn(gs, sheet, 2, gs.COL['Status'], 'Interviewing');
  const [line] = activity(sheet);
  assert.equal(line.Change, 'Applied → Interviewing');
  assert.equal(line.By, 'you');
  assert.equal(line.Why, 'edited in the sheet');

  typeIn(gs, sheet, 2, gs.COL['Status'], 'Interviewing');  // unchanged: nothing new
  assert.equal(activity(sheet).length, 1);
  typeIn(gs, sheet, 2, gs.COL['Location'], 'Remote');  // other columns aren't status changes
  assert.equal(activity(sheet).length, 1);
});

test("the script's status changes are not logged twice as yours", () => {
  const { sheet } = sync([APPLIED], [REJECTION]);
  assert.equal(activity(sheet).filter((l) => l.By === 'you').length, 0);
});

test('a new Activity tab starts with the history in the Status notes', () => {
  const gs = loadScript();
  const sheet = new FakeSheet([APPLIED, ['12/2/2026', 'Brightwater', 'Engineer', 'Rejected', 'NA']]);
  gs.loadColumns(sheet);
  const status = gs.COL['Status'];
  sheet.getRange(3, status).setNote([
    '12/9/2026 3:40 AM → Rejected (email 12/9/2026 3:10 AM from Brightwater: "Update")',
    '12/2/2026 9:00 AM → Applied (email 12/2/2026 8:55 AM from Brightwater: "Thanks for applying" [new row])',
  ].join('\n'));
  sheet.getRange(2, status).setNote('12/5/2026 2:40 AM → Posting removed (posting check (ostrow.example): page returned HTTP 404)');
  gs.markRemoved(sheet, 3, 'Posting Link set to NA');  // first change since the tab existed

  const lines = activity(sheet);
  assert.deepEqual(lines.map((l) => `${l.Company}: ${l.Change} [${l.By}]`), [
    'Brightwater: Rejected → Posting removed [posting check]',
    'Brightwater: Applied → Rejected [email]',
    'Ostrow Group: → Posting removed [posting check]',
    'Brightwater: new row: Applied [email]',
  ]);
});

test('only the newest ACTIVITY_MAX lines are kept', () => {
  const { sheet, gs } = sync([APPLIED], []);
  gs.ACTIVITY_MAX = 3;
  for (const s of ['Interview?', 'Interviewing', 'Rejected', 'Withdrawn']) typeIn(gs, sheet, 2, gs.COL['Status'], s);
  assert.deepEqual(activity(sheet).map((l) => l.Change),
    ['Rejected → Withdrawn', 'Interviewing → Rejected', 'Interview? → Interviewing']);
});

test('text from an email cannot become a formula in the log', () => {
  const { sheet, gs } = sync([['12/1/2026', '=IMPORTDATA("https://x")', 'Analyst', 'Applied', 'https://x']], []);
  gs.markRemoved(sheet, 2, 'posting check (x): page returned HTTP 404');
  assert.equal(activity(sheet)[0].Company, 'IMPORTDATA("https://x")');
});

// Deleting a row's values (the Delete key) leaves its notes behind, and appendRow writes the next new row
// into that emptied row. The new row must not inherit the old row's history.
test('a new row written into a cleared row starts with no old notes', () => {
  const { sheet, gs } = sync([APPLIED], [ACK]);
  const last = sheet.getLastRow();
  sheet.getRange(last, 1, 1, sheet.getLastColumn()).setValues([Array(sheet.getLastColumn()).fill('')]);
  gs.handleMessage(sheet, require('./harness').message({
    from: 'Brenvik Recruiting Team <jobs@brenvik.example>',
    subject: 'Brenvik Application Update',
    body: 'Thank you for your interest in the Data Engineer position with Brenvik. We have decided to move forward with other candidates.',
    date: new Date(2026, 11, 5, 9, 30),
  }));
  const row = sheet.rows().findIndex((r) => r.Company === 'Brenvik') + 2;
  assert.ok(row >= 2);
  const statusNote = sheet.getRange(row, gs.COL.Status).getNote();
  assert.doesNotMatch(statusNote, /Halvorsen/);
  assert.equal(statusNote.split('\n').length, 1);
  assert.doesNotMatch(sheet.getRange(row, gs.COL.Company).getNote(), /Halvorsen/);
});

test('an email line keeps the email text, redacted, in the Email column', () => {
  const { sheet } = sync([APPLIED], [{
    from: 'Ostrow Group Recruiting <jobs@ostrow.example>',
    subject: 'Your application to Ostrow Group',
    body: 'Hi Sam Rivera,\nUnfortunately, we have decided to move forward with other candidates. Questions? Call 555-201-3344 or write sam.rivera@example.com. Req R-104233.',
  }], { MY_INFO: 'Sam, Rivera, sam.rivera@example.com, 555-201-3344' });
  const [line] = activity(sheet);
  assert.match(line.Email, /Unfortunately, we have decided to move forward with other candidates\./);
  assert.doesNotMatch(line.Email, /Sam|Rivera|555|example\.com|104233/);
});
