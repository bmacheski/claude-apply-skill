// Corrections: when you change a Company or Role the script filled, it's logged in the Corrections tab as an error,
// with the email that caused it. These tests show what counts (your changes to script-filled values, once each) and
// what doesn't (the script's own writes, rows /apply added, clearing a cell, other columns). Made-up names only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const { sync, typeIn } = require('./harness');

const RUNS = Number(process.env.FC_RUNS) || 200;
const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : undefined;

const ACK = {
  from: 'Halvorsen Labs <no-reply@us.greenhouse-mail.io>',
  subject: 'Thank you for applying to Halvorsen Labs',
  body: "Hi Sam,\n\nThanks for applying to Halvorsen Labs! We've received your application for the Senior Frontend Engineer role and our team will review it shortly.\n\nBest,\nHalvorsen Labs Recruiting",
};
const ACK2 = {
  from: 'Brightwater Analytics <no-reply@hire.lever.co>',
  subject: 'Thanks for your application to Brightwater Analytics',
  body: 'Hi Sam, thank you for your interest in Brightwater Analytics. We received your application for Data Platform Engineer and will be in touch.',
};
// The patterns can't name the company: the row gets the sender's address and is saved for review.
const NO_COMPANY = {
  from: 'Jordan Ames <jordan.ames@gmail.com>',
  subject: 'Quick question',
  body: 'Hi Sam, thanks for applying! We received your application for the Frontend Lead role.',
};
// Neither company nor role: both are left for the review.
const NO_COMPANY_NO_ROLE = {
  from: 'Jordan Ames <jordan.ames@gmail.com>',
  subject: 'Quick question',
  body: "Hi Sam, I'm helping a client fill their Frontend Lead role. Thanks for applying! Talk soon.",
};

// The Corrections tab: summary rows (by "Source|Field"), then the log as objects.
function corrections(sheet) {
  const tab = sheet.getParent().getSheetByName('Corrections');
  if (!tab) return null;
  const rows = tab.data;
  const head = rows.findIndex((r) => r[0] === 'When');
  const summary = {};
  rows.slice(2, head).forEach((r) => { summary[r[0] + '|' + r[1]] = { filled: r[2], corrected: r[3], rate: r[4], unflagged: r[5] }; });
  const log = rows.slice(head + 1).map((r) => Object.fromEntries(rows[head].map((h, i) => [h, r[i]])));
  return { summary, log };
}

const col = (gs, h) => gs.COL[h];

test('a row the script creates notes what it wrote and where from, with the email on Company', () => {
  const { sheet, gs } = sync([], [ACK]);
  const company = sheet.getRange(2, col(gs, 'Company')).getNote();
  const role = sheet.getRange(2, col(gs, 'Role')).getNote();
  assert.match(company, /^Filled by script \(email\) on .*\nValue: Halvorsen Labs\n\nSubject: Thank you for applying/);
  assert.match(role, /^Filled by script \(email\) on .*\nValue: Senior Frontend Engineer$/);

  const flagged = sync([], [NO_COMPANY]);
  assert.match(flagged.sheet.getRange(2, col(flagged.gs, 'Company')).getNote(), /^Filled by script \(email, saved for review\)/);
});

test('changing a script-filled company is logged once, with the email, and the summary counts it', () => {
  const { sheet, gs } = sync([], [ACK]);
  typeIn(gs, sheet, 2, col(gs, 'Company'), 'Halvorsen Laboratories');
  const c = corrections(sheet);
  assert.equal(c.log.length, 1);
  const [entry] = c.log;
  assert.equal(entry.Field, 'Company');
  assert.equal(entry['Script wrote'], 'Halvorsen Labs');
  assert.equal(entry['Changed to'], 'Halvorsen Laboratories');
  assert.equal(entry.Source, 'email');
  assert.equal(entry['Was saved for review'], 'no');
  assert.match(entry.Email, /^Subject: Thank you for applying to Halvorsen Labs/);
  assert.deepEqual(c.summary['email|Company'], { filled: 1, corrected: 1, rate: '100%', unflagged: 1 });
  assert.deepEqual(c.summary['email|Role'], { filled: 1, corrected: 0, rate: '0%', unflagged: 0 });
  assert.match(sheet.getRange(2, col(gs, 'Company')).getNote(), /\nCorrected by you on .*: Halvorsen Laboratories\n/);
  assert.equal(sheet.getParent().getSheetByName('Corrections').isSheetHidden(), true);  // out of the way until you look

  // A second change to the same cell is the same error, not a new one.
  typeIn(gs, sheet, 2, col(gs, 'Company'), 'Halvorsen Labs Inc');
  assert.equal(corrections(sheet).log.length, 1);
});

test('a role correction takes the email from the Company note; a flagged row is marked as such', () => {
  const { sheet, gs } = sync([], [NO_COMPANY]);
  typeIn(gs, sheet, 2, col(gs, 'Role'), 'Frontend Lead Engineer');
  const [entry] = corrections(sheet).log;
  assert.equal(entry.Field, 'Role');
  assert.equal(entry['Was saved for review'], 'yes');
  assert.match(entry.Email, /Frontend Lead role/);
  assert.equal(corrections(sheet).summary['email|Role'].unflagged, 0);
});

test('not corrections: rows /apply added, the same value, a cleared cell, other columns', () => {
  const { sheet, gs } = sync([['12/1/2026', 'Ostrow Group', 'Data Analyst', 'Applied', 'https://x']], []);
  typeIn(gs, sheet, 2, col(gs, 'Company'), 'Ostrow Group LLC');  // no note: not filled by the script
  assert.equal(corrections(sheet), null);

  const made = sync([], [ACK]);
  typeIn(made.gs, made.sheet, 2, col(made.gs, 'Company'), 'Halvorsen Labs');  // unchanged
  typeIn(made.gs, made.sheet, 2, col(made.gs, 'Role'), '');  // cleared
  typeIn(made.gs, made.sheet, 2, col(made.gs, 'Status'), 'Interview?');  // not tracked
  assert.equal(corrections(made.sheet), null);
});

test("the Claude review's fills are noted as its own, and its writes are never counted as corrections", () => {
  const { sheet, gs } = sync([], [NO_COMPANY_NO_ROLE]);
  const text = String(sheet.getRange(2, col(gs, 'Review Text')).getValue());
  // The email doesn't name the company, so the review can only fill the role.
  assert.equal(sheet.rows()[0].Role, '');
  sheet.getRange(2, col(gs, 'Review Answer')).setValue(JSON.stringify([{ role: 'Frontend Lead', status: 'Interview?' }]));
  gs.applyReviewAnswers(sheet);
  assert.match(text, /Frontend Lead/);
  assert.match(sheet.getRange(2, col(gs, 'Role')).getNote(), /^Filled by script \(Claude review\) on .*\nValue: Frontend Lead/);
  assert.equal(corrections(sheet), null);  // the script wrote it, you didn't

  typeIn(gs, sheet, 2, col(gs, 'Role'), 'Frontend Team Lead');
  const [entry] = corrections(sheet).log;
  assert.equal(entry.Source, 'Claude review');
  assert.match(entry.Email, /Frontend Lead role/);  // from the Company note the email sync left
});

test('a paste across several rows logs each changed script-filled cell', () => {
  const { sheet, gs } = sync([], [ACK, ACK2]);
  const c = col(gs, 'Company');
  assert.equal(col(gs, 'Role'), c + 1);
  typeIn(gs, sheet, 2, c, [['Halvorsen Labs', 'Senior Frontend Developer'], ['Brightwater', 'Data Platform Engineer']]);
  const log = corrections(sheet).log.map((e) => `${e.Field}: ${e['Script wrote']} -> ${e['Changed to']}`).sort();
  assert.deepEqual(log, ['Company: Brightwater Analytics -> Brightwater', 'Role: Senior Frontend Engineer -> Senior Frontend Developer']);
});

test('property: only your first change to a script-filled Company or Role is logged, whatever you edit', () => {
  const edit = fc.record({
    row: fc.integer({ min: 2, max: 4 }),
    field: fc.constantFrom('Company', 'Role', 'Status', 'Location'),
    value: fc.oneof(fc.constant(''), fc.constant('Halvorsen Labs'), fc.constant('Senior Frontend Engineer'), fc.string({ maxLength: 12 })),
  });
  fc.assert(fc.property(fc.array(edit, { maxLength: 12 }), (edits) => {
    // Rows 2-3 come from email (script-filled); row 4 was added by /apply.
    const { sheet, gs } = sync([['12/1/2026', 'Ostrow Group', 'Data Analyst', 'Applied', 'https://x']], [ACK, ACK2]);
    assert.equal(sheet.getLastRow(), 4);
    const apply = sheet.rows().findIndex((r) => r.Company === 'Ostrow Group') + 2;
    const scriptValue = {};
    for (let r = 2; r <= 4; r++) {
      for (const f of ['Company', 'Role']) {
        const note = sheet.getRange(r, col(gs, f)).getNote();
        if (r !== apply) assert.match(note, /^Filled by script/);
        scriptValue[`${r}|${f}`] = r === apply ? null : String(sheet.getRange(r, col(gs, f)).getValue());
      }
    }
    const counted = new Set();
    for (const e of edits) {
      typeIn(gs, sheet, e.row, col(gs, e.field), e.value);
      const key = `${e.row}|${e.field}`;
      const v = String(e.value).trim();
      if (scriptValue[key] && !counted.has(key) && v && v.replace(/\s+/g, ' ') !== scriptValue[key]) counted.add(key);
    }
    const c = corrections(sheet);
    assert.equal(c ? c.log.length : 0, counted.size);
  }), { numRuns: RUNS, seed: SEED });
});
