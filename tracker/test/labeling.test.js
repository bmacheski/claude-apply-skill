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

test('labelTrackedMail reads the Company column once even across many inbox emails', () => {
  const gs = loadScript();
  const emails = Array.from({ length: 15 }, (_, i) => resumeReceived(i === 0 ? 'Harborline' : `OtherCo${i}`));
  gs.GmailApp = fakeGmail(emails);
  const sheet = new FakeSheet([['12/2/2026', 'Harborline', 'Engineer', 'Applied', 'https://x']]);
  gs.loadColumns(sheet);
  let reads = 0;
  const origGetRange = sheet.getRange.bind(sheet);
  sheet.getRange = (...args) => { reads++; return origGetRange(...args); };
  gs.labelTrackedMail(sheet, SINCE);
  assert.equal(reads, 1);
});

test('the sync matches rows with no cached Company column: only labeling caches it, so an edit or re-sort mid-run is seen', () => {
  const gs = loadScript();
  gs.GmailApp = fakeGmail([resumeReceived('Harborline')]);
  const sheet = new FakeSheet([['12/2/2026', 'Harborline', 'Engineer', 'Applied', 'https://x']]);
  gs.SpreadsheetApp.getActiveSpreadsheet = () => ({ getSheetByName: () => sheet });

  gs.Date = class extends Date { getDay() { return 3; } };  // a weekday, whatever day the tests run
  const seen = [];
  gs.applyReviewAnswers = () => seen.push(gs.companyCache);
  gs.handleMessage = () => seen.push(gs.companyCache);
  gs.reviewWithClaude = () => { seen.push(gs.companyCache); return false; };
  gs.updateCorrectionSummary = () => {};
  gs.correctionsSheet = () => null;
  gs.checkPostings = () => {};
  gs.syncEmails();
  assert.equal(seen.length, 3);
  seen.forEach((c) => assert.equal(c, null));
});

// ---------- labelJobSiteMail(): the Jobs filter, run by the script ----------

function runFilter(emails, opts) {
  const gs = loadScript(opts && opts.props);
  const gmail = fakeGmail(emails, opts);
  gs.GmailApp = gmail;
  const labeled = gs.labelJobSiteMail(SINCE);
  return { gs, gmail, labeled: Array.from(labeled, (t) => t.subject) };
}

test('the Jobs filter query lists every phrase and job-site domain, in the form a Gmail filter takes', () => {
  const gs = loadScript();
  const q = gs.jobsFilterQuery();
  assert.match(q, /^\{"thank you for applying" "your application" .*"interest in employment"\} OR from:\{greenhouse\.io greenhouse-mail\.io .*\}$/);
  for (const d of ['lever.co', 'myworkday.com', 'ashbyhq.com', 'workablemail.com', 'applytojob.com', 'paycomonline.net', 'wellfound.com', 'adp.com']) {
    assert.ok(q.split(/[{} ]/).includes(d), d);
  }
  assert.ok(q.length < 1500, 'fits in a Gmail filter');
});

test('the filter search looks past the inbox for new mail without the label, never Spam or your own mail', () => {
  const { gs, gmail } = runFilter([]);
  assert.deepEqual(gmail.queries, [`in:anywhere -in:spam -label:Jobs -from:me after:${SINCE} (${gs.jobsFilterQuery()})`]);
});

test("a hiring system's mail is labeled even when the company isn't in the sheet yet", () => {
  const { gmail, labeled } = runFilter([
    { from: 'Quillmark <no-reply@us.greenhouse-mail.io>', subject: 'Quillmark: next steps', body: 'We received what you sent and will be in touch.', date: NEW },
  ]);
  assert.deepEqual(labeled, ['Quillmark: next steps']);
  assert.deepEqual(gmail.threads[0].labels, ['Jobs']);
});

test('a job phrase labels mail from any sender, whatever its case or punctuation', () => {
  const { labeled } = runFilter([
    { from: 'Talent <talent@quillmark.example>', subject: 'Re: Your  Application', body: 'Hi Sam, a quick note.', date: NEW },
    { from: 'Talent <talent@quillmark.example>', subject: 'Hello', body: 'We have RECEIVED YOUR RESUME, thanks.', date: NEW },
  ]);
  assert.deepEqual(labeled, ['Re: Your  Application', 'Hello']);
});

test('mail with neither a job site nor a job phrase is not labeled', () => {
  const { labeled } = runFilter([
    { from: 'Daily Brief <digest@dailybrief.example>', subject: 'Your morning brief', body: 'Interviews with three founders.', date: NEW },
  ]);
  assert.deepEqual(labeled, []);
});

test("a payroll system's pay and benefits mail is not labeled; its application mail is", () => {
  const { labeled } = runFilter([
    { from: 'Payroll <noreply@adp.com>', subject: 'Your pay statement is ready', body: 'Moving forward, statements will be paperless.', date: NEW },
    { from: 'Fenwick Analytics <noreply@paylocity.com>', subject: 'Thank you', body: 'Thank you for applying for the Data Engineer position.', date: NEW },
  ]);
  assert.deepEqual(labeled, ['Thank you']);
});

test('the filter skips mail older than the last sync and volunteer organizations on the ignore list', () => {
  const old = { from: 'Quillmark <no-reply@lever.co>', subject: 'Old', body: 'Thank you for applying.', date: new Date(2026, 10, 20) };
  const volunteer = { from: 'Harbor STEM <no-reply@lever.co>', subject: 'Volunteer', body: 'Thank you for applying.', date: NEW };
  const { labeled } = runFilter([old, volunteer], { props: { IGNORED_ORGS: 'HarborSTEM' } });
  assert.deepEqual(labeled, []);
});

test('without a Jobs label the filter searches and labels nothing', () => {
  const { gmail, labeled } = runFilter([{ from: 'Quillmark <no-reply@lever.co>', subject: 'Hi', body: 'Thank you for applying.', date: NEW }], { hasLabel: false });
  assert.deepEqual(labeled, []);
  assert.equal(gmail.queries.length, 0);
});
