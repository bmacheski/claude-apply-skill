// Job emails the sync reads but acts on with no change are logged in the Activity tab too, so the evening audit
// can catch an update that was missed (a rejection read as a confirmation, an interview skipped as account mail).
// Made-up names only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sync } = require('./harness');

function activity(sheet) {
  const tab = sheet.getParent().getSheetByName('Activity');
  if (!tab) return [];
  const [head, ...rows] = tab.data;
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const APPLIED = ['12/1/2026', 'Quillmark', 'Data Analyst', 'Applied', 'https://quillmark.example/jobs/7'];

test('an email that leaves the status as it was is logged as no change, with how it was read', () => {
  const { sheet } = sync([APPLIED], [{
    from: 'Quillmark Talent <talent@quillmark.example>',
    subject: 'Thank you for applying to Quillmark',
    body: 'We have received your application for the Data Analyst role.',
  }]);
  const [line] = activity(sheet);
  assert.equal(line.Company, 'Quillmark');
  assert.equal(line.Role, 'Data Analyst');
  assert.equal(line.Change, 'no change (email read as Applied, status stays Applied)');
  assert.equal(line.By, 'email');
  assert.match(line.Why, /^email .* from Quillmark Talent: "Thank you for applying to Quillmark"$/);
  assert.equal(sheet.rows()[0].Status, 'Applied');
});

test('an email skipped as account or unfinished-application mail is logged as skipped', () => {
  const { sheet } = sync([APPLIED], [{
    from: 'Quillmark Careers <careers@quillmark.example>',
    subject: 'Verify your email address',
    body: 'Please verify your email address to activate your candidate account.',
  }]);
  const [line] = activity(sheet);
  assert.equal(line.Change, 'skipped (account or unfinished-application email)');
  assert.equal(line.By, 'email');
  assert.match(line.Why, /"Verify your email address"$/);
  assert.equal(sheet.rows().length, 1);
});

test('a real change is still logged once, with no extra no-change line', () => {
  const { sheet } = sync([APPLIED], [{
    from: 'Quillmark Talent <talent@quillmark.example>',
    subject: 'Your application to Quillmark',
    body: 'Unfortunately, we have decided to move forward with other candidates.',
  }]);
  const lines = activity(sheet);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].Change, 'Applied → Rejected');
});

test('mail you sent yourself is not logged', () => {
  const { sheet } = sync([APPLIED], [{
    from: 'Sam Rivera <sam.rivera@example.com>',
    subject: 'Re: Data Analyst at Quillmark',
    body: 'Thanks, Tuesday works for me.',
  }], { MY_INFO: 'Sam, Rivera, sam.rivera@example.com' });
  assert.equal(activity(sheet).length, 0);
});
