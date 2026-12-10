// Review Text (what the review task reads) hides people: your own details and any recruiter's name,
// including names their address doesn't show.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, message } = require('./harness');

const gs = loadScript({ MY_INFO: 'Sam, Rivera, sam.rivera@example.com, 555-201-3344' });
const reviewText = (e) => gs.trimEmail(message({ subject: 'Thanks for applying', ...e }));

test('your details and a recruiter writing from their own address are hidden', () => {
  const t = reviewText({ from: 'Jordan Ames <jordan.ames@quillfield.io>', subject: 'Sam, next steps at Quillfield',
    body: 'Hi Sam Rivera, call me at 555-201-3344 or jordan.ames@quillfield.io.\nThanks,\nJordan Ames' });
  for (const s of ['Sam', 'Rivera', '555-201-3344', 'Jordan', 'Ames', 'jordan.ames']) assert.ok(!t.includes(s), `${s} leaked: ${t}`);
});

test('a recruiter\'s name is hidden even when their address doesn\'t contain it', () => {
  const cases = [
    { from: 'Tamsin Holloway <careers@quorvant.com>', name: /Tamsin|Holloway/ },
    { from: 'Ellery Voss | Brackenridge <talent@brackenridge.io>', name: /Ellery|Voss/, keep: /Brackenridge/ },
    { from: 'Wren - QX Talent Team <jobs@qxlabs.com>', name: /Wren/, keep: /QX Talent Team/ },
    { from: 'Priya Nandakumar <corvex@myworkday.com>', name: /Priya|Nandakumar/ },
  ];
  for (const c of cases) {
    const t = reviewText({ from: c.from, body: 'Hi Sam,\nWe received your application.\nBest,\n' + c.from.replace(/<.*>/, '').trim() });
    assert.doesNotMatch(t, c.name, c.from);
    assert.match(t, /From: \[name\]/, c.from);
    if (c.keep) assert.match(t.split('\n')[1], c.keep, c.from);
  }
});

test('a person signing a company email is hidden; a company\'s own name stays', () => {
  const signed = reviewText({ from: 'Solvig <hr@careers-solvig.com>',
    body: 'Dear Sam,\nWe received your application for Front-End Engineer.\nRegards,\nDana Whitcomb\nSolvig' });
  assert.doesNotMatch(signed, /Dana|Whitcomb/);
  const company = reviewText({ from: 'no-reply@ninebridge.com', subject: 'Thank you for applying to Hearth Solutions',
    body: 'Sam,\nThanks for applying to Hearth Solutions.\nRegards,\nHearth Solutions' });
  assert.match(company, /Regards,\nHearth Solutions/);
  const jobSite = reviewText({ from: 'Lumen Recovery <do-not-reply@mail.paylocity.com>',
    body: 'Dear Sam,\nWe appreciate the time you took to apply.\nBest,\nLumen Recovery Talent Acquisition Team' });
  assert.match(jobSite, /From: Lumen Recovery \(@mail\.paylocity\.com\)/);
});
