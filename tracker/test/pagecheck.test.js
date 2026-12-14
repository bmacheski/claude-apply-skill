// postingState() on a plain careers page: only what a reader would see decides the result.
// Real job pages carry reCAPTCHA and CDN bot-check scripts, and keep "job not found" messages in
// their scripts for later; none of that may count. UrlFetchApp is stubbed, so nothing is fetched.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript } = require('./harness');

const LINK = 'https://careers.harborline.example/jobs/4411?lang=en-us';
const JOB = '<h1>Data Analyst</h1><h2>Responsibilities</h2><p>Build reports for the ops team.</p>';

function judge(html, code = 200) {
  const gs = loadScript();
  gs.UrlFetchApp = { fetch: () => ({ getResponseCode: () => code, getContentText: () => html, getHeaders: () => ({}) }) };
  const state = gs.postingState(LINK);
  return { state, why: gs.removedWhy };
}
const page = (body, head = '') => `<html><head><title>Data Analyst - Harborline</title>${head}</head><body>${body}</body></html>`;

test('a job page with a reCAPTCHA on its apply form is live, not a bot check', () => {
  const html = page(JOB + '<label id="app-recaptcha-label">Human Check</label><div class="g-recaptcha"></div>'
    + '<small>This site is protected by reCAPTCHA.</small>',
    '<script src="https://www.google.com/recaptcha/api.js" async defer></script>');
  assert.equal(judge(html).state, 'live');
});

test("a CDN's background bot-check script and captcha strings in scripts don't count", () => {
  const html = page(JOB + '<script>var u="/cdn-cgi/challenge-platform/scripts/jsd/main.js";</script>'
    + '<script type="application/json">{"reviewCaptchaError":"We couldn\'t verify you"}</script>');
  assert.equal(judge(html).state, 'live');
});

test('a real bot-check page is still unknown', () => {
  assert.equal(judge(page('<h1>Just a moment...</h1><p>Enable JavaScript and cookies to continue</p>')).state, 'unknown');
  assert.equal(judge(page('<p>Verify you are human by completing the action below.</p>')).state, 'unknown');
  assert.equal(judge(page('<p>Press &amp; Hold to confirm you are a human (and not a bot).</p>')).state, 'unknown');
});

test('"job not found" wording kept in a script is not a removal', () => {
  const html = page(JOB + '<script>window.i18n={"jobNotFoundMessage":"This job post is no longer available"}</script>');
  assert.equal(judge(html).state, 'live');
});

test('a script cut off by the 300 KB read limit is not read as page text', () => {
  const html = page(JOB + '<script>var pad="' + 'x'.repeat(300000) + '";var msg="This job is no longer accepting applications.";</script>');
  assert.equal(judge(html).state, 'live');
});

test('removal wording the reader sees is still removed', () => {
  let r = judge(page('<p>This position has been filled.</p>'));
  assert.equal(r.state, 'removed');
  assert.match(r.why, /position has been filled/);
  r = judge(page("<p>We're sorry… the job you are trying to apply for has been filled.</p>"));
  assert.equal(r.state, 'removed');
});

// Phenom career sites ship a hidden "has been filled" block on every job page, live or not.
function judgeAt(link, html, code = 200) {
  const gs = loadScript();
  gs.UrlFetchApp = { fetch: () => ({ getResponseCode: () => code, getContentText: () => html, getHeaders: () => ({}) }) };
  return gs.postingState(link);
}
const PHENOM = 'https://careers.harborline.example/us/en/job/DATA0042/Data-Analyst';
const phenom = (data) => page("<div class=\"ph-hidden\">We're sorry… the job you are trying to apply for has been filled.</div>",
  '<script>phApp.ddo = {"jobDetail":{"data":{"job":' + data + '}}};</script><script src="https://cdn.phenompeople.com/x.js"></script>');

test("a live Phenom job page is live despite its hidden 'has been filled' block", () => {
  assert.equal(judgeAt(PHENOM, phenom('{"jobId":"DATA0042","title":"Data Analyst"}')), 'live');
});

test('a Phenom page without its job in the data is unknown, and its 410 is removed', () => {
  assert.equal(judgeAt(PHENOM, phenom('{}')), 'unknown');
  assert.equal(judgeAt(PHENOM, '', 410), 'removed');
});

test('a page with no job text on it is unreadable, not live', () => {
  const shell = page('<a href="/">Careers Home</a><div id="root"></div><footer>© Harborline</footer>',
    '<script>window.i18n={"notFound":"This job may be no longer available"}</script>');
  assert.equal(judge(shell).state, 'unreadable');
});

test('HTTP 404 is still removed and 403 still unknown', () => {
  assert.equal(judge('', 404).state, 'removed');
  assert.equal(judge(page(JOB), 403).state, 'unknown');
});
