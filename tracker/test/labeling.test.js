// labelTrackedMail(): inbox mail that names a company already in the sheet, and talks about an application, gets
// the Jobs label, however the company words it. All names are made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, FakeSheet, message } = require('./harness');

const SINCE = Math.floor(new Date(2026, 11, 1).getTime() / 1000);
const NEW = new Date(2026, 11, 11, 13, 31);

// A Gmail stand-in: each email is a one-message thread; addLabel() is recorded on the thread.
function fakeGmail(emails, { hasLabel = true } = {}) {
  const label = { name: 'Jobs' };
  const threads = emails.map((e, i) => ({
    id: 't' + i, labels: [], subject: e.subject,
    getId() { return this.id; },
    getMessages: () => [message(e)],
    addLabel(l) { this.labels.push(l.name); return this; },
  }));
  const queries = [];
  return {
    threads, queries,
    getUserLabelByName: (n) => (hasLabel && n === 'Jobs' ? label : null),
    search(q) { queries.push(q); return threads; },
  };
}

function run(emails, opts) {
  const gs = loadScript(opts && opts.props);
  const gmail = fakeGmail(emails, opts);
  gs.GmailApp = gmail;
  const sheet = new FakeSheet([
    ['12/2/2026', 'Harborline', 'Senior Software Engineer', 'Applied', 'https://x'],
    ['12/3/2026', 'Fenwick Analytics, LLC', 'Data Engineer', 'Applied', 'https://y'],
  ]);
  gs.loadColumns(sheet);
  const labeled = gs.labelTrackedMail(sheet, SINCE);
  return { gmail, labeled: Array.from(labeled, (t) => t.subject) };
}

// Worded so the Gmail filter's phrases ("your application", "thank you for applying") all miss it.
const resumeReceived = (company) => ({
  from: `${company} <noreply@applytojob.com>`,
  subject: "Sam, we've received your resume",
  body: `Hello Sam,\n\nThank you for your interest in employment at ${company}. If your qualifications match our needs, we will contact you.\n\n- ${company}`,
  date: NEW,
});

test('a confirmation from a company in the sheet gets the Jobs label, whatever its wording', () => {
  const { gmail, labeled } = run([resumeReceived('Harborline')]);
  assert.deepEqual(labeled, ["Sam, we've received your resume"]);
  assert.deepEqual(gmail.threads[0].labels, ['Jobs']);
});

test('the same email from a company that is not in the sheet is left alone', () => {
  const { gmail, labeled } = run([resumeReceived('Quillmark')]);
  assert.deepEqual(labeled, []);
  assert.deepEqual(gmail.threads[0].labels, []);
});

test("the company's own address counts, and a legal suffix in the sheet doesn't stop the match", () => {
  const { labeled } = run([
    { from: 'Talent Team <careers@harborline.com>', subject: 'Next steps', body: 'We would like to set up an interview for the role.', date: NEW },
    { from: 'Fenwick Analytics <hiring@fenwick-mail.com>', subject: 'Your application', body: 'Thanks for applying, Sam.', date: NEW },
  ]);
  assert.deepEqual(labeled, ['Next steps', 'Your application']);
});

test("a company's mail that isn't about an application (a newsletter) is not labeled", () => {
  const { labeled } = run([
    { from: 'Harborline <news@harborline.com>', subject: 'Our winter product update', body: 'New features are here. Read the blog.', date: NEW },
  ]);
  assert.deepEqual(labeled, []);
});

test('a company only mentioned in the body of unrelated mail is not labeled', () => {
  const { labeled } = run([
    { from: 'Daily Brief <digest@dailybrief.example>', subject: 'Your morning brief', body: 'Tech: Harborline is hiring 200 engineers this spring.', date: NEW },
  ]);
  assert.deepEqual(labeled, []);
});

test('mail older than the last sync is not labeled', () => {
  const { labeled } = run([{ ...resumeReceived('Harborline'), date: new Date(2026, 10, 20) }]);
  assert.deepEqual(labeled, []);
});

test('volunteer organizations on the ignore list are never labeled', () => {
  const { labeled } = run([resumeReceived('Harborline')], { props: { IGNORED_ORGS: 'Harborline' } });
  assert.deepEqual(labeled, []);
});

test('the search reads only new inbox mail without the label, never Spam or your own mail', () => {
  const { gmail } = run([]);
  assert.equal(gmail.queries.length, 1);
  assert.equal(gmail.queries[0], `in:inbox -in:spam -label:Jobs -from:me after:${SINCE}`);
});

test('without a Jobs label nothing is searched or labeled', () => {
  const { gmail, labeled } = run([resumeReceived('Harborline')], { hasLabel: false });
  assert.deepEqual(labeled, []);
  assert.equal(gmail.queries.length, 0);
});
