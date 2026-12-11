// "Interviewing" is set by hand from the dropdown. An interview email leaves it alone; a rejection still wins.
// All names are made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sync } = require('./harness');

const ROW = [['11/20/2026', 'Quillmark', 'Data Platform Engineer', 'Interviewing', 'https://x']];
const from = 'Quillmark Recruiting <talent@quillmark.example>';

test('an interview email leaves an Interviewing row as it is', () => {
  const { sheet } = sync(ROW, [{ from, subject: 'Next steps: schedule your interview',
    body: 'Hi Sam, we would like to schedule an interview for the Data Platform Engineer role. Please pick a time.' }]);
  assert.equal(sheet.rows()[0].Status, 'Interviewing');
});

test('a rejection after interviews changes Interviewing to Rejected', () => {
  const { sheet } = sync(ROW, [{ from, subject: 'Your application to Quillmark',
    body: 'Hi Sam, thank you for interviewing with us. Unfortunately, we have decided not to move forward with your application for the Data Platform Engineer role.' }]);
  assert.equal(sheet.rows()[0].Status, 'Rejected');
});
