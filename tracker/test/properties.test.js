// Property tests: random companies, roles, senders and email wordings, checked against rules
// that must hold for every email. fast-check shrinks a failure to the smallest example and prints
// a seed; rerun one with  FC_SEED=<seed> npm test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const { faker } = require('@faker-js/faker');
const { sync, loadScript } = require('./harness');

const RUNS = Number(process.env.FC_RUNS) || 300;
const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : undefined;
const check = (prop) => fc.assert(prop, { numRuns: RUNS, seed: SEED });

// ---------- generators ----------

const word = fc.constantFrom('Acme', 'Vector360', 'Bright', 'Path', 'Blue', 'Linx', 'Nova', 'Health', 'Labs',
  'Systems', 'Data', 'Cloud', 'North', 'Star', 'Quick', 'Base', 'Apex', 'Velyx', 'Zeta', 'Onyx', 'Software',
  'Group', 'AI', 'Hal\'s', 'K-T', 'Q7USA');
// Plain names: words only. These must always come out right.
// (Names under 3 letters, like a company called just "AI", are never matched on purpose; see examples.test.js.)
const plainCompany = fc.array(word, { minLength: 1, maxLength: 3 }).map((w) => w.join(' ')).filter((c) => c !== 'AI');
// Names with legal suffixes and punctuation, like "Smith & Jones, P.A." or "ACME, LLC".
const suffixedCompany = fc.tuple(plainCompany, fc.constantFrom(' Inc', ', Inc.', ' LLC', ', LLC', ' & Co', ', P.A.', ' Corp.'))
  .map(([c, s]) => c + s);
// Realistic names from Faker: "Kerluke Inc", "Langosh and Sons", "VonRueden - Runolfsson",
// "Bauch, Lehner and Mueller", "Rau-Price, Abshire-Fritsch and Donnelly". fast-check picks Faker's seed,
// so a failure is reproducible from the printed seed (it shrinks the seed number, not the name).
const fakerCompany = fc.integer({ min: 1, max: 2 ** 31 - 1 }).map((seed) => { faker.seed(seed); return faker.company.name(); });

const level = fc.constantFrom('', 'Junior ', 'Senior ', 'Associate ', 'Lead ', 'Staff ');
const field = fc.array(fc.constantFrom('AI', 'Automation', 'Software', 'Data', 'Platform', 'Solutions',
  'Operations', 'Integration', 'Product', 'Front End', 'and'), { minLength: 1, maxLength: 3 }).map((w) => w.join(' '));
const title = fc.constantFrom('Engineer', 'Analyst', 'Specialist', 'Developer', 'Consultant');
const plainRole = fc.tuple(level, field, title).map(([l, f, t]) => `${l}${f} ${t}`.replace(/\s+/g, ' ').trim())
  .filter((r) => !/^and\b|\band and\b/.test(r));
// Roles with punctuation, like "Jr. Data Engineer - Billing Systems" or "Engineer (Remote)".
const trickyRole = fc.tuple(fc.constantFrom('Jr. ', 'Sr. ', ''), plainRole, fc.constantFrom('', ' II', ' (Remote)', ' - Applied AI', ', Platform'))
  .map(([a, r, b]) => a + r + b).filter((r) => r !== r.replace(/^(Jr\.|Sr\.) /, '') || /[(,-]/.test(r))
  .filter((r) => r.split(' ').length <= 10);  // the script ignores "roles" over 10 words, on purpose

// Senders that carry no company name, so the company has to come from the text.
const atsSender = fc.constantFrom('no-reply@us.greenhouse-mail.io', '"Greenhouse" <no-reply@greenhouse.io>',
  'Workday <myworkday@wd5.myworkday.com>', 'notifications@smartrecruiters.com', 'Lever <no-reply@hire.lever.co>',
  'do-not-reply@ashbyhq.com', 'Rippling <no-reply@rippling.com>');

// Wordings seen from real job sites. {C} = company, {R} = role.
const REJECTIONS = [
  ['Thank you for applying to {C}!', 'Thank you again for your interest in {C}.\n\nI regret to share that we have decided not to proceed with your candidacy for the {R} role.'],
  ['Your application to {C}', 'Thank you for your interest in the {R} position at {C}. Unfortunately, we will not be moving forward with your application.'],
  ['Thank you for your application to {C}', 'Hi Sam,\n\nThanks for applying for the {R} position. After careful review, we have decided to move forward with other candidates.'],
  ['Application Status Update', 'Dear Sam,\n\nThank you for your interest in the {R} position at {C}. We have decided to pursue other candidates whose experience more closely matches our needs.'],
  ['{C} - {R}', 'Thank you for applying for the {R} role at {C}. Unfortunately we have decided not to move forward.'],
  ['Thank you for your interest in {C}', 'We received your application for {R} at {C}. We regret to inform you that the position has been filled.'],
];
const ACKS = [
  ['Thank you for applying to {C}', 'We have received your application for the {R} position and will review it shortly.'],
  ['{C} - Application Received', 'Thank you for applying for the {R} role at {C}.'],
  ['Thanks for applying to {C}!', 'Hi Sam, thank you for your application for the {R} role.'],
];
const INTERVIEWS = [
  ['Next steps with {C}', 'Thanks for applying for the {R} role at {C}. We would like to schedule a phone screen.'],
  ['{C}: interview for {R}', 'We would like to invite you to interview for the {R} position. Please share your availability for next week.'],
];
const fill = ([s, b], c, r) => ({ subject: s.split('{C}').join(c).split('{R}').join(r), body: b.split('{C}').join(c).split('{R}').join(r) });

const gs = loadScript();  // for the pure helpers (normalize, companyFromText, ...)
const sameCompany = (a, b) => gs.normalize(String(a)) === gs.normalize(String(b));

// ---------- new rows from unknown companies ----------

function newRowProperty(company, role, templates, status) {
  return fc.property(company, role, atsSender, fc.constantFrom(...templates), (c, r, from, t) => {
    const { sheet } = sync([], [{ from, ...fill(t, c, r) }]);
    const rows = sheet.rows();
    assert.equal(rows.length, 1, 'exactly one new row');
    assert.ok(sameCompany(rows[0].Company, c), `Company: got "${rows[0].Company}", want "${c}"`);
    assert.equal(rows[0].Role, r, `Role: got "${rows[0].Role}", want "${r}"`);
    assert.equal(rows[0].Status, status);
  });
}

test('rejection from a job-site sender: company, role and Rejected come from the text', () => {
  check(newRowProperty(plainCompany, plainRole, REJECTIONS, 'Rejected'));
});
test('acknowledgement from a job-site sender: company, role and Applied', () => {
  check(newRowProperty(plainCompany, plainRole, ACKS, 'Applied'));
});
test('interview request from a job-site sender: company, role and Interview?', () => {
  check(newRowProperty(plainCompany, plainRole, INTERVIEWS, 'Interview?'));
});
test('company names with legal suffixes and punctuation (Inc., LLC, P.A.)', () => {
  check(fc.property(suffixedCompany, plainRole, atsSender, fc.constantFrom(...REJECTIONS, ...ACKS), (c, r, from, t) => {
    const { sheet } = sync([], [{ from, ...fill(t, c, r) }]);
    assert.ok(sameCompany(sheet.rows()[0].Company, c), `Company: got "${sheet.rows()[0].Company}", want "${c}"`);
  }));
});
test('realistic company names (Faker): company, role and status come from the text', () => {
  check(fc.property(fakerCompany, plainRole, atsSender, fc.constantFrom(
    ...REJECTIONS.map((t) => [t, 'Rejected']), ...ACKS.map((t) => [t, 'Applied']), ...INTERVIEWS.map((t) => [t, 'Interview?'])),
  (c, r, from, [t, status]) => {
    const { sheet } = sync([], [{ from, ...fill(t, c, r) }]);
    const row = sheet.rows()[0];
    assert.ok(sameCompany(row.Company, c), `Company: got "${row.Company}", want "${c}"`);
    assert.equal(row.Role, r, `Role: got "${row.Role}", want "${r}"`);
    assert.equal(row.Status, status);
  }));
});

test('realistic company names (Faker) already in the sheet: the email updates that row and only that row', () => {
  check(fc.property(fc.uniqueArray(fakerCompany, { minLength: 2, maxLength: 12, selector: (c) => gs.normalize(c) }),
    fc.nat(), plainRole, atsSender, fc.constantFrom(...REJECTIONS), (companies, pick, r, from, t) => {
      const target = companies[pick % companies.length];
      // As above: when one name contains another ("Kerluke" and "Kerluke Inc"), the longest wins by design.
      fc.pre(companies.every((c) => c === target || !gs.containsWord(gs.normalize(target), gs.normalize(c))));
      const rows = companies.map((c) => ['11/20/2026', c, 'Some Role', 'Applied', 'https://example.com/job']);
      const { sheet } = sync(rows, [{ from, ...fill(t, target, r) }]);
      assert.equal(sheet.rows().length, companies.length, `no new row for "${target}"`);
      for (const row of sheet.rows()) assert.equal(row.Status, row.Company === target ? 'Rejected' : 'Applied', `${row.Company} (email for "${target}")`);
    }));
});

test('role titles with punctuation (Jr., (Remote), - Applied AI)', () => {
  check(fc.property(plainCompany, trickyRole, atsSender, fc.constantFrom(...REJECTIONS), (c, r, from, t) => {
    const { sheet } = sync([], [{ from, ...fill(t, c, r) }]);
    assert.equal(sheet.rows()[0].Role, r, `Role: got "${sheet.rows()[0].Role}", want "${r}"`);
  }));
});

// ---------- existing rows ----------

test('an email naming a company already in the sheet updates that row and only that row', () => {
  check(fc.property(
    fc.uniqueArray(plainCompany, { minLength: 1, maxLength: 6, selector: (c) => gs.normalize(c) }),
    fc.nat(), plainRole, atsSender, fc.constantFrom(...REJECTIONS),
    (companies, pick, r, from, t) => {
      // Skip cases where one company's name contains another's ("Acme" and "Acme Labs"): the longest wins by design.
      const target = companies[pick % companies.length];
      fc.pre(companies.every((c) => c === target || !gs.containsWord(gs.normalize(target), gs.normalize(c))));
      const rows = companies.map((c) => ['11/20/2026', c, 'Some Role', 'Applied', 'https://example.com/' + encodeURIComponent(c)]);
      const { sheet } = sync(rows, [{ from, ...fill(t, target, r) }]);
      const after = sheet.rows();
      assert.equal(after.length, companies.length, 'no new row');
      for (const row of after) assert.equal(row.Status, row.Company === target ? 'Rejected' : 'Applied', row.Company);
    }));
});

test('statuses never move backward, whatever order the emails arrive in', () => {
  const kinds = { Applied: ACKS, Rejected: REJECTIONS, 'Interview?': INTERVIEWS };
  const rank = { Applied: 1, 'Interview?': 2, Rejected: 3 };
  check(fc.property(plainCompany, plainRole, fc.array(fc.constantFrom('Applied', 'Rejected', 'Interview?'), { minLength: 1, maxLength: 5 }),
    (c, r, seq) => {
      const emails = seq.map((k, i) => ({ from: `${c} <jobs@example.com>`, ...fill(kinds[k][i % kinds[k].length], c, r) }));
      const { sheet } = sync([['11/20/2026', c, r, 'Applied']], emails);
      const want = seq.reduce((best, k) => (rank[k] > rank[best] ? k : best), 'Applied');
      assert.equal(sheet.rows()[0].Status, want);
    }));
});

// ---------- helpers on arbitrary text ----------

test('companyFromText / roleFromText never throw, and only return short text taken from the email', () => {
  const text = fc.oneof(fc.string(), fc.string({ unit: 'grapheme' }), fc.lorem({ maxCount: 30 }),
    fc.tuple(fc.lorem({ maxCount: 8 }), plainCompany, plainRole).map(([l, c, r]) => `${l} applying to ${c} for the ${r} role ${l}`));
  const squash = (s) => s.replace(/\s+/g, ' ');
  check(fc.property(text, text, (subject, body) => {
    const c = gs.companyFromText(subject, body);
    const r = gs.roleFromText(subject + '\n' + body);
    for (const [v, max] of [[c, 5], [r, 10]]) {
      assert.equal(typeof v, 'string');
      if (!v) continue;
      assert.ok(v.split(' ').length <= max, `too long: "${v}"`);
      assert.ok(!/[\n@]/.test(v), `bad character in "${v}"`);
      assert.ok(squash(subject + ' ' + body).includes(v), `"${v}" is not in the email`);
    }
  }));
});

test('a company name never matches inside a longer word', () => {
  check(fc.property(word, fc.stringMatching(/^[a-z0-9]{1,4}$/), fc.stringMatching(/^[a-z0-9]{0,4}$/), (w, pre, post) => {
    const name = gs.normalize(w);
    assert.equal(gs.containsWord(pre + name + post, name), false);
    assert.equal(gs.containsWord(`hello ${name}, thanks`, name), true);
  }));
});

test('normalize is stable: normalizing twice changes nothing', () => {
  check(fc.property(fc.string(), (s) => { assert.equal(gs.normalize(gs.normalize(s)), gs.normalize(s)); }));
});

test('a recruiter (Faker person) writing from the company\'s domain: the company, never their name', () => {
  const person = fc.integer({ min: 1, max: 2 ** 31 - 1 }).map((seed) => {
    faker.seed(seed);
    return { first: faker.person.firstName(), last: faker.person.lastName() };
  }).filter(({ first, last }) => /^[A-Za-z]+$/.test(first + last));
  check(fc.property(fakerCompany, plainRole, person, fc.constantFrom('first.last', 'first', 'flast'), (company, role, p, style) => {
    const domain = company.toLowerCase().replace(/[^a-z0-9]/g, '') + '.example';
    fc.pre(domain.length > 10 && !domain.includes(p.first.toLowerCase()) && !domain.includes(p.last.toLowerCase()));
    const local = style.replace('first', p.first.toLowerCase()).replace('last', p.last.toLowerCase()).replace(/^f(?=[a-z]{3})/, p.first[0].toLowerCase());
    const { sheet } = sync([], [{
      from: `${p.first} ${p.last} <${local}@${domain}>`,
      subject: 'Your application',
      body: `Hi Sam,\n\nThanks for applying for the ${role} role. Could you share your availability for a call?\n\n${p.first} ${p.last}\nRecruiter, ${company}`,
    }]);
    const [row] = sheet.rows();
    assert.ok(!String(row.Company).includes(p.last), `got the recruiter's name: ${row.Company}`);
    assert.ok(sameCompany(row.Company, company) || row['Review Text'] !== '', `wrong and not flagged: ${row.Company}`);
  }));
});
