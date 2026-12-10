// Several applications to the same company: the email's role decides which row changes,
// and an email that doesn't say which job changes nothing and is saved for review.
const test = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const { sync } = require('./harness');

const RUNS = Number(process.env.FC_RUNS) || 300;
const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : undefined;
const check = (prop) => fc.assert(prop, { numRuns: RUNS, seed: SEED });

const acme = (role, status = 'Applied') => ['11/20/2026', 'Acme', role, status, 'https://example.com/' + encodeURIComponent(role)];
const statuses = (sheet) => sheet.rows().map((r) => `${r.Role}: ${r.Status}`);

test('a rejection naming one role updates only that role\'s row', () => {
  const { sheet } = sync([acme('Data Analyst'), acme('Automation Engineer')], [{
    from: 'no-reply@us.greenhouse-mail.io',
    subject: 'Thank you for applying to Acme',
    body: 'Unfortunately we will not be moving forward with your application for the Automation Engineer role.',
  }]);
  assert.deepEqual(statuses(sheet), ['Data Analyst: Applied', 'Automation Engineer: Rejected']);
});

test('the longer matching role wins: "Senior Automation Engineer" over "Automation Engineer"', () => {
  const { sheet } = sync([acme('Automation Engineer'), acme('Senior Automation Engineer')], [{
    from: 'Acme Recruiting <jobs@acme.example>',
    subject: 'Your application',
    body: 'Thanks for your interest in the Senior Automation Engineer position. Unfortunately we have decided not to move forward.',
  }]);
  assert.deepEqual(statuses(sheet), ['Automation Engineer: Applied', 'Senior Automation Engineer: Rejected']);
});

test('an email that does not say which job changes nothing and is saved for review on the newest row', () => {
  const { sheet } = sync([acme('Data Analyst'), acme('Automation Engineer')], [{
    from: 'Acme Recruiting <jobs@acme.example>',
    subject: 'Your application to Acme',
    body: 'Unfortunately we will not be moving forward.',
  }]);
  assert.deepEqual(statuses(sheet), ['Data Analyst: Applied', 'Automation Engineer: Applied']);
  const [older, newest] = sheet.rows();
  assert.equal(older['Review Text'], '');
  assert.match(newest['Review Text'], /^Which job\? Acme has 2 applications: Data Analyst \| Automation Engineer\nSubject: Your application to Acme/);
});

test('one application per company: unchanged, the only row is updated even without a role in the email', () => {
  const { sheet } = sync([acme('Data Analyst')], [{
    from: 'Acme Recruiting <jobs@acme.example>', subject: 'Update', body: 'Unfortunately we will not be moving forward.',
  }]);
  assert.deepEqual(statuses(sheet), ['Data Analyst: Rejected']);
});

test('the same role applied to twice (a reposted job): the newest row is updated', () => {
  const { sheet } = sync([acme('Data Analyst', 'Rejected'), acme('Data Analyst')], [{
    from: 'Acme Recruiting <jobs@acme.example>', subject: 'Update',
    body: 'We would like to schedule a phone screen for the Data Analyst role.',
  }]);
  assert.deepEqual(statuses(sheet), ['Data Analyst: Rejected', 'Data Analyst: Interview?']);
});

test('property: with several roles at one company, an email naming one role changes only that row', () => {
  const role = fc.tuple(fc.constantFrom('', 'Junior ', 'Senior ', 'Lead '), fc.constantFrom('Data', 'Automation', 'Platform', 'Solutions', 'Product'),
    fc.constantFrom('Engineer', 'Analyst', 'Specialist', 'Consultant')).map(([a, b, c]) => `${a}${b} ${c}`);
  const wording = fc.constantFrom(
    (r) => `Unfortunately we will not be moving forward with your application for the ${r} role.`,
    (r) => `Thank you for your interest in the ${r} position. Unfortunately, we have decided not to move forward.`,
    (r) => `We regret to inform you that the ${r} position has been filled.`);
  check(fc.property(fc.uniqueArray(role, { minLength: 2, maxLength: 5 }), fc.nat(), wording, (roles, pick, say) => {
    const target = roles[pick % roles.length];
    // A role that contains the target ("Senior Data Engineer" vs "Data Engineer") is also named by the email;
    // the longer one would win, so keep only cases where the target is the longest role the email names.
    fc.pre(roles.every((r) => r === target || !` ${target} `.includes(` ${r} `) || r.length < target.length));
    fc.pre(roles.every((r) => r === target || !` ${r} `.includes(` ${target} `)));
    const { sheet } = sync(roles.map((r) => acme(r)), [{ from: 'no-reply@us.greenhouse-mail.io', subject: 'Thank you for applying to Acme', body: say(target) }]);
    for (const row of sheet.rows()) assert.equal(row.Status, row.Role === target ? 'Rejected' : 'Applied', row.Role);
    assert.equal(sheet.rows().length, roles.length, 'no new row');
  }));
});
