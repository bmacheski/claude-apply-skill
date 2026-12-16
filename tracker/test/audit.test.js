// The Activity audit's fixed checks. Made-up companies only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { audit, checkLine, companyInSubject, senderLabel } = require('../audit/checks');

const HEAD = ['When', 'Company', 'Role', 'Change', 'By', 'Why', 'Email', 'Check'];
const line = (o) => ({ when: '12/10/2026 9:00 AM', company: 'Harborline', role: 'Data Analyst', by: 'email', why: '', ...o });
const rules = (o) => checkLine(line(o)).map((h) => h.rule);

test('a change to the same status is flagged', () => {
  assert.deepEqual(rules({ change: 'Rejected → Rejected', why: 'email 12/10/2026 9:00 AM from Harborline Talent: "Harborline update"' }), ['same-status']);
  assert.deepEqual(rules({ change: 'Applied → Rejected', why: 'email 12/10/2026 9:00 AM from Harborline Talent: "Harborline update"' }), []);
});

test('a rejection from a confirmation subject is flagged', () => {
  assert.deepEqual(rules({ change: '→ Rejected', why: 'email 12/12/2026 1:07 PM from Harborline Workday Alert: "Application Received for Data Analyst"' }),
    ['confirmation-as-rejection']);
  assert.deepEqual(rules({ change: '→ Rejected', why: 'email 12/12/2026 1:07 PM from Harborline Talent: "Thank you for applying - an update on your application"' }), []);
  // A confirmation that set Applied is fine.
  assert.deepEqual(rules({ change: 'new row: Applied', why: 'email 12/12/2026 1:07 PM from Harborline Talent: "Application Received for Data Analyst"' }), []);
});

test('an email about another company is flagged', () => {
  assert.deepEqual(rules({ company: 'Fenwick Analytics', change: 'new row: Rejected',
    why: 'email 12/9/2026 1:35 PM from talent@quillmark.com: "Update about your application to Quillmark" [new row]' }), ['other-company']);
  // The sender's domain alone, when the subject names no company.
  assert.deepEqual(rules({ company: 'Fenwick Analytics', change: '→ Rejected', why: 'email 12/9/2026 1:35 PM from talent@quillmark.com: "Your application"' }), ['other-company']);
  // Same company, written differently: no flag.
  assert.deepEqual(rules({ company: 'Fenwick Analytics, LLC', change: '→ Rejected', why: 'email 12/9/2026 from no-reply@fenwick.io: "Your application with Fenwick Analytics"' }), []);
  assert.deepEqual(rules({ company: 'F-W (Fenwick Works)', change: '→ Rejected', why: 'email 12/9/2026 from no-reply@f-w.com: "Regarding your application at F-W"' }), []);
  // A shared hiring system's address says nothing.
  assert.deepEqual(rules({ company: 'Fenwick Analytics', change: '→ Rejected', why: 'email 12/9/2026 from no-reply@us.greenhouse-mail.io: "Your application"' }), []);
  // A display name with no address is not compared.
  assert.deepEqual(rules({ company: 'Fenwick Analytics', change: '→ Rejected', why: 'email 12/9/2026 from Dana Ortiz: "Thank You"' }), []);
});

test('helpers read subjects and senders', () => {
  assert.equal(companyInSubject('Update about your application to Quillmark'), 'Quillmark');
  assert.equal(companyInSubject('Your application to Quillmark for Data Analyst'), 'Quillmark');
  assert.equal(companyInSubject('Application Received for Data Analyst'), '');
  assert.equal(senderLabel('talent@mail.quillmark.co.uk'), 'co');  // documented limit: two-part endings
  assert.equal(senderLabel('no-reply@us.greenhouse-mail.io'), 'greenhouse-mail');
  assert.equal(senderLabel('Quillmark Talent'), '');
});

test('a change that was undone later counts as a corrected mistake, not a new flag', () => {
  const values = [HEAD,
    ['12/14/2026 10:00 AM', 'Harborline', 'Data Analyst', 'Rejected → Applied', 'Claude', 'Claude: restored; the email was a confirmation', '', ''],
    ['12/14/2026 12:40 AM', 'Harborline', 'Data Analyst', '→ Rejected', 'email', 'email 12/12/2026 1:07 PM from Harborline Alert: "Application Received for Data Analyst"', '', ''],
    ['12/14/2026 9:00 AM', 'Quillmark', 'Engineer', 'Posting removed → Applied', 'you', 'you: changed Status', '', ''],
    ['12/13/2026 2:40 AM', 'Quillmark', 'Engineer', 'Applied → Posting removed', 'posting check', 'posting check (quillmark.com): page said "no longer"', '', ''],
  ];
  const r = audit(values);
  assert.deepEqual(r.flags, []);
  assert.deepEqual(r.corrected.map((c) => c.row).sort(), [3, 5]);
  assert.equal(r.stats.correctedMistakes, 2);
  assert.equal(r.stats.automaticChanges, 2);
});

test('lines with a Check value are skipped unless asked for all', () => {
  const values = [HEAD,
    ['12/10/2026', 'Harborline', 'Data Analyst', 'Rejected → Rejected', 'email', 'email 12/10/2026 from Harborline: "Update"', '', '✓'],
    ['12/11/2026', 'Fenwick Analytics', 'Engineer', 'Rejected → Rejected', 'email', 'email 12/11/2026 from Fenwick: "Update"', '', ''],
  ];
  assert.deepEqual(audit(values).flags.map((f) => f.row), [3]);
  assert.deepEqual(audit(values, { onlyUnchecked: false }).flags.map((f) => f.row), [2, 3]);
});

test('an Activity tab without a Check column works', () => {
  const values = [HEAD.slice(0, 7), ['12/10/2026', 'Harborline', 'Data Analyst', 'Applied → Rejected', 'email', 'email 12/10/2026 from Harborline: "Update"', '']];
  const r = audit(values);
  assert.deepEqual(r.flags, []);
  assert.equal(r.unflagged.length, 1);
});

test('an email you sent, filed as a new row, is flagged', () => {
  const values = [HEAD,
    ['12/15/2026 2:40 PM', 'Dana', 'Workflow Engineer', 'new row: Needs review', 'email', 'email 12/15/2026 2:04 PM from Dana: "Workflow Engineer – Dana Ortiz: Responses to Your Questions" [new row, saved for review]', '', ''],
    ['12/15/2026 11:08 AM', 'Quillmark', 'Workflow Engineer', 'new row: Applied', 'Claude', 'user said: already applied', '', ''],
  ];
  const [flag] = audit(values, { me: ['Dana Ortiz', 'Dana'] }).flags;
  assert.deepEqual(flag.rules, ['from-me']);
  // A common title at two employers, each named by its own email, is not a mistake.
  const common = [HEAD,
    ['12/11/2026', 'Fenwick', 'Software Engineer III', 'new row: Rejected', 'email', 'email 12/11/2026 from no-reply@greenhouse-mail.io: "Your application to Fenwick" [new row]', '', ''],
    ['12/7/2026', 'Harborline', 'Software Engineer III', 'new row: Applied', 'email', 'email 12/7/2026 from Harborline HR: "Harborline - Applicant Update" [new row]', '', ''],
  ];
  assert.deepEqual(audit(common).flags, []);
});

test('a repeated role is compared with the Applications tab too', () => {
  // The email names no company: the row's company came from somewhere else.
  const values = [HEAD, ['12/15/2026', 'Fenwick', 'Platform Engineer II', 'new row: Rejected', 'email', 'email 12/15/2026 from Dana Ortiz: "Following up"', '', '']];
  const applications = [['Date Applied', 'Company', 'Role'], ['12/1/2026', 'Harborline', 'Platform Engineer II'], ['12/2/2026', 'Fenwick', 'Platform Engineer II']];
  assert.deepEqual(audit(values, { applications }).flags[0].rules, ['duplicate-role']);
  // The same company applying twice to one title is not a mistake.
  assert.deepEqual(audit(values, { applications: applications.slice(0, 1).concat([applications[2]]) }).flags, []);
});


test('a line flagged earlier and then undone is re-marked as corrected', () => {
  const values = [HEAD,
    ['12/14/2026 10:00 AM', 'Harborline', 'Data Analyst', 'Rejected → Applied', 'Claude', 'Claude: restored', '', ''],
    ['12/14/2026 12:40 AM', 'Harborline', 'Data Analyst', '→ Rejected', 'email', 'email 12/12/2026 from Harborline: "Application Received"', '', '⚠ confirmation-as-rejection: …'],
  ];
  assert.deepEqual(audit(values).corrected.map((c) => c.row), [3]);
  // Already marked corrected: not listed again.
  values[2][7] = '✓ corrected later';
  assert.deepEqual(audit(values).corrected, []);
});

test('a skipped or no-change email whose subject reads like a rejection or an interview is flagged', () => {
  const why = (s) => `email 12/16/2026 9:00 AM from Harborline Talent: "${s}"`;
  assert.deepEqual(rules({ change: 'no change (email read as Applied, status stays Applied)',
    why: why('Thank you for applying - unfortunately we will not be moving forward') }), ['missed-update']);
  assert.deepEqual(rules({ company: '', role: '', change: 'skipped (account or unfinished-application email)',
    why: why('Schedule your interview with Harborline') }), ['missed-update']);
});

test('a no-change line that fits its email is not flagged', () => {
  const why = (s) => `email 12/16/2026 9:00 AM from Harborline Talent: "${s}"`;
  assert.deepEqual(rules({ change: 'no change (email read as Applied, status stays Applied)', why: why('Thank you for applying to Harborline') }), []);
  assert.deepEqual(rules({ change: 'no change (email read as Rejected, status stays Rejected)', why: why('Unfortunately, an update on your application') }), []);
  assert.deepEqual(rules({ change: 'no change (email read as Interview?, status stays Interviewing)', why: why('Next steps: schedule your interview') }), []);
  assert.deepEqual(rules({ company: '', role: '', change: 'skipped (account or unfinished-application email)', why: why('Verify your email address') }), []);
});
