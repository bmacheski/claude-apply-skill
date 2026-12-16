// The "Review Text" column: emails the patterns can't fully handle are saved, trimmed, for the
// scheduled Claude review task. These tests check when text is saved and what is (not) in it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const { sync, loadScript, message, HEADERS } = require('./harness');

const RUNS = Number(process.env.FC_RUNS) || 300;
const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : undefined;
const check = (prop) => fc.assert(prop, { numRuns: RUNS, seed: SEED });
const gs = loadScript();

test('company found and role found: nothing is saved for review', () => {
  const { sheet } = sync([], [{
    from: 'no-reply@us.greenhouse-mail.io',
    subject: 'Thank you for applying to Vector360!',
    body: 'Unfortunately we have decided not to proceed with your candidacy for the Junior AI and Workflow Engineer role.',
  }]);
  assert.equal(sheet.rows()[0]['Review Text'], '');
  assert.doesNotMatch(sheet.rows()[0]['Last Change'], /saved for review/);
});

test('no company in the text: the row keeps the sender and the email is saved for review', () => {
  const { sheet } = sync([], [{
    from: 'no-reply@us.greenhouse-mail.io',
    subject: 'An update',
    body: 'Hi Sam,\nUnfortunately we will not be moving forward with the Data Analyst role.',
  }]);
  const row = sheet.rows()[0];
  assert.equal(row.Company, 'no-reply@us.greenhouse-mail.io');
  assert.match(row['Review Text'], /^Subject: An update\nFrom: \(@us\.greenhouse-mail\.io\)\nDate: /);
  assert.match(row['Review Text'], /not be moving forward with the Data Analyst role/);
  assert.match(row['Last Change'], /saved for review/);
});

test('a known company with an email the patterns cannot classify: saved on that row, status unchanged', () => {
  const { sheet } = sync([['11/20/2026', 'Brightpath', 'Analyst', 'Applied']], [{
    from: 'Brightpath <talent@brightpath.example>',
    subject: 'Quick question',
    body: 'Hi Sam, are you still interested in the role? Let us know.',
  }]);
  assert.equal(sheet.rows()[0].Status, 'Applied');
  assert.match(sheet.rows()[0]['Review Text'], /still interested/);
});

test('several unclassified emails pile up on one row, oldest dropped past the cap', () => {
  const emails = Array.from({ length: 8 }, (_, i) => ({
    from: 'Brightpath <talent@brightpath.example>', subject: `Note ${i}`, body: `Message number ${i}. ` + 'x'.repeat(1200),
  }));
  const { sheet } = sync([['11/20/2026', 'Brightpath', 'Analyst', 'Applied']], emails);
  const text = sheet.rows()[0]['Review Text'];
  assert.ok(text.length <= 6000, `length ${text.length}`);
  assert.match(text, /Note 7/, 'newest kept');
  assert.doesNotMatch(text, /Note 0/, 'oldest dropped');
});

test('trimEmail drops quoted replies, signatures, footers and links', () => {
  const t = gs.trimEmail(message({
    from: 'Acme <jobs@acme.com>',
    subject: 'Your application',
    body: [
      'Hi Sam,', '', '', 'We would love to chat. Book a time: https://cal.example.com/acme?token=SECRET123',
      '', '--', 'Jane Recruiter', 'Acme Inc.', '',
      'On Mon, Dec 1, 2026 at 9:00 AM Sam <me@example.com> wrote:', '> my original note', '> with private details',
    ].join('\n'),
  }));
  assert.match(t, /We would love to chat\. Book a time: \[link\]/);
  for (const gone of [/SECRET123/, /cal\.example\.com/, /Jane Recruiter/, /wrote:/, /private details/, /\n\n/]) {
    assert.doesNotMatch(t, gone);
  }
});

test('trimEmail cuts at "unsubscribe" and privacy footers', () => {
  const t = gs.trimEmail(message({
    from: 'x@y.com', subject: 's',
    body: 'Thanks for applying.\nUnsubscribe from these emails\nPrivacy Policy | Terms',
  }));
  assert.match(t, /Thanks for applying\.$/);
});

test('property: trimmed text is short, link-free, and never includes quoted reply lines', () => {
  const line = fc.oneof(fc.lorem({ maxCount: 12 }), fc.constant('see https://x.example.com/a?b=c'),
    fc.constant('> quoted secret'), fc.constant(''), fc.string({ maxLength: 80 }));
  check(fc.property(fc.array(line, { maxLength: 60 }), fc.lorem({ maxCount: 6 }), (lines, subject) => {
    const t = gs.trimEmail(message({ from: 'a@b.com', subject, body: lines.join('\n') }));
    assert.ok(t.length <= 1500, `length ${t.length}`);
    assert.ok(t.startsWith('Subject: '));
    assert.doesNotMatch(t, /https?:\/\//);
    assert.doesNotMatch(t, /quoted secret/);
  }));
});

// ---- redaction: what the review task (an LLM) must not see ----

const ME = { MY_INFO: 'Sam, Rivera, sam.rivera@example.com, 555-201-7788' };
const reviewOf = (email, props = ME) => {
  const s = loadScript(props);
  return s.trimEmail(message(email));
};

test('your name, email and phone (from MY_INFO) are replaced, wherever they appear', () => {
  const t = reviewOf({
    from: 'Acme Careers <jobs@acme.example>',
    subject: 'Sam, your application',
    body: 'Hi Sam Rivera,\n\nWe will call you at 555-201-7788 or write to sam.rivera@example.com about the Data Analyst role.',
  });
  assert.ok(!/Sam|Rivera|sam\.rivera|201-7788/.test(t), t);
  assert.match(t, /Hi \[me\] \[me\]/);
  assert.match(t, /Data Analyst role/);
});

test('without MY_INFO, emails and phone numbers are still replaced', () => {
  const t = reviewOf({ from: 'Acme <jobs@acme.example>', subject: 'Hi',
    body: 'Reach me at (404) 555-0199 or +1 404.555.0123, or jane.doe@acme.example.' }, {});
  assert.ok(!/555|jane/.test(t), t);
  assert.equal((t.match(/\[phone\]/g) || []).length, 2);
  assert.match(t, /\[email\]/);
});

test('a recruiter: their name and mailbox are replaced, the company domain and name are kept', () => {
  const t = reviewOf({
    from: 'Jordan Ames <jordan.ames@quillfield.example>',
    subject: 'Quillfield - next steps',
    body: 'Hi Sam,\n\nThanks for applying for the Full Stack Developer role.\n\nJordan Ames\nTalent Partner, Quillfield',
  });
  assert.ok(!/Jordan|Ames|jordan/.test(t), t);
  assert.match(t, /From: \[name\] \(@quillfield\.example\)/);
  assert.match(t, /Talent Partner, Quillfield/);
  assert.match(t, /Full Stack Developer role/);
});

test('salary figures and long codes are replaced; company names with digits are kept', () => {
  const t = reviewOf({ from: 'Vector360 <jobs@vector360.example>', subject: 'Offer details',
    body: 'Vector360 can offer $95,000 - $110,000 (or $120k). Candidate ID: A7734921, req R-10423, zip 62701.' });
  assert.ok(!/95,000|110,000|120k|7734921|10423|62701/.test(t), t);
  assert.match(t, /Vector360 can offer \[amount\]/);
  assert.equal((t.match(/\[id\]/g) || []).length, 3);
});

test('property: random personal details never survive, and the role wording always does', () => {
  const { faker } = require('@faker-js/faker');
  const person = fc.integer({ min: 1, max: 2 ** 31 - 1 }).map((seed) => {
    faker.seed(seed);
    const first = faker.person.firstName(), last = faker.person.lastName();
    return { first, last, email: faker.internet.email({ firstName: first, lastName: last }),
      phone: faker.helpers.arrayElement(['###-###-####', '(###) ###-####', '###.###.####', '+1 ### ### ####'])
        .replace(/#/g, () => faker.number.int({ min: 2, max: 9 })) };
  }).filter((p) => /^[A-Za-z]+$/.test(p.first + p.last) && p.first.length >= 3 && p.last.length >= 3);
  check(fc.property(person, (p) => {
    const t = reviewOf({ from: 'Acme Careers <jobs@acme.example>', subject: `${p.first}, an update`,
      body: `Hi ${p.first} ${p.last},\n\nWe tried ${p.phone} and ${p.email} about the Data Analyst role. Unfortunately we will not be moving forward.` },
    { MY_INFO: [p.first, p.last, p.email, p.phone].join(', ') });
    // Whole words: "Ana" is inside "Data Analyst", and that's fine.
    for (const v of [p.first, p.last, p.email, p.phone]) {
      const esc = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      assert.ok(!new RegExp(`(^|[^\\w])${esc}(?!\\w)`).test(t), `"${v}" survived:\n${t}`);
    }
    assert.match(t, /Data Analyst role\. Unfortunately we will not be moving forward/);
  }));
});

test('saving Review Text keeps every row one line tall and clips the text, even after the new row is sorted into place', () => {
  const { sheet } = sync([
    ['11/1/2026', 'Initech', 'Data Analyst', 'Applied', 'https://x'],
    ['12/9/2026', 'Globex', 'Engineer', 'Applied', 'https://y'],
  ], [{
    from: 'no-reply@us.greenhouse-mail.io',
    subject: 'An update',
    body: 'Line one\nLine two\nLine three\nSomething the patterns cannot classify.',
    date: new Date(2026, 11, 4, 9, 30),
  }]);
  const rows = sheet.rows();
  const saved = rows.findIndex((r) => r['Review Text'] !== '') + 2;  // sheet row number
  assert.equal(saved, 3, 'the new row sorts between the two existing ones');
  for (let r = 2; r <= sheet.getLastRow(); r++) assert.equal(sheet.heights[r], 21, `row ${r} height`);
  assert.equal(sheet.wraps[`${saved - 1},${HEADERS.indexOf('Review Text')}`], 'CLIP');
});

test('Last Change is clipped to its column when the script writes it (a status change on an existing row)', () => {
  const { sheet } = sync([['11/1/2026', 'Initech', 'Data Analyst', 'Applied', 'https://x']], [{
    from: 'Initech Recruiting <jobs@initech.example>',
    subject: 'Your application to Initech for the Data Analyst role, with a long subject line',
    body: 'Unfortunately we will not be moving forward.',
  }]);
  assert.equal(sheet.rows()[0].Status, 'Rejected');
  assert.equal(sheet.wraps[`1,${HEADERS.indexOf('Last Change')}`], 'CLIP');  // row 2, Last Change (0-based indexes)
  assert.equal(sheet.heights[2], 21);
});

test('a message you sent yourself in a labeled thread adds no row', () => {
  const props = { MY_INFO: 'Sam, Rivera, sam.rivera@example.com' };
  const { sheet } = sync([], [{
    from: 'Sam Rivera <sam.rivera@example.com>',
    subject: 'Data Analyst role: answers to your questions',
    body: 'Hi, thank you for your interest. Here are my answers about the Data Analyst role.',
  }], props);
  assert.equal(sheet.rows().length, 0);
});

test('mail from a company still adds a row when MY_INFO is set', () => {
  const props = { MY_INFO: 'Sam, Rivera, sam.rivera@example.com' };
  const { sheet } = sync([], [{
    from: 'no-reply@us.greenhouse-mail.io',
    subject: 'Thank you for applying to Vector360!',
    body: 'We received your application for the Data Analyst role.',
  }], props);
  assert.equal(sheet.rows().length, 1);
});
