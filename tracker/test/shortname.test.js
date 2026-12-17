// An email that uses a shorter company name than the row ("Harbor HR" for "Harbor Builders Inc.") updates that row
// when the role matches too, instead of adding a duplicate row with no link.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sync } = require('./harness');

const row = (company, role) => ['12/1/2026', company, role, 'Applied', 'https://example.com/' + encodeURIComponent(role), 'Tampa, FL'];
const summary = (sheet) => sheet.rows().map((r) => `${r.Company} | ${r.Role}: ${r.Status}`);

test('a short sender name plus the role updates the existing row: no duplicate', () => {
  const { sheet } = sync([row('Harbor Builders Inc.', 'Field Data Specialist')], [{
    from: 'Harbor HR <noreply@harbor.example>',
    subject: 'Thank you for your application!',
    body: 'Thank you for applying for the Field Data Specialist position. Unfortunately we have decided not to move forward.',
  }]);
  assert.deepEqual(summary(sheet), ['Harbor Builders Inc. | Field Data Specialist: Rejected']);
});

test('the first word matches but the role does not: a new row, the existing one is untouched', () => {
  const { sheet } = sync([row('Harbor Builders Inc.', 'Field Data Specialist')], [{
    from: 'Harbor HR <noreply@harbor.example>',
    subject: 'Thank you for your application!',
    body: 'Thank you for applying for the Payroll Clerk position. Unfortunately we have decided not to move forward.',
  }]);
  assert.equal(sheet.rows().length, 2);
  assert.equal(sheet.rows().find((r) => r.Company === 'Harbor Builders Inc.').Status, 'Applied');
});

test('two companies share a first word: the role decides which one', () => {
  const { sheet } = sync([row('Quillmark Civil', 'Data Engineer'), row('Quillmark Health Partners', 'Innovation Developer')], [{
    from: 'Quillmark Talent <jobs@quillmark.example>',
    subject: 'Your application',
    body: 'We would like to schedule a phone screen for the Innovation Developer role.',
  }]);
  assert.deepEqual(summary(sheet), ['Quillmark Civil | Data Engineer: Applied', 'Quillmark Health Partners | Innovation Developer: Interview?']);
});

test('a generic first word ("The") never matches on its own', () => {
  const { sheet } = sync([row('The Fenwick Center', 'Data Analyst')], [{
    from: 'The Talent Team <jobs@other.example>',
    subject: 'Thank you for your application!',
    body: 'Thank you for applying for the Data Analyst position. Unfortunately we have decided not to move forward.',
  }]);
  assert.equal(sheet.rows().find((r) => r.Company === 'The Fenwick Center').Status, 'Applied');
});
