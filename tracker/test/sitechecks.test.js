// postingState() on job sites whose pages are built by JavaScript, so their visible text can't say whether
// the job is up: Workable and BambooHR are asked through their APIs, Lever through its API and then its job page, iCIMS through its iframe view, and
// UltiPro through the job data in its page. Company names are made up; UrlFetchApp is stubbed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript } = require('./harness');

// routes: [regex, {code, body, location}] tried in order; the URLs fetched are recorded.
function judgeAt(link, routes) {
  const gs = loadScript();
  const fetched = [];
  gs.UrlFetchApp = {
    fetch: (url) => {
      fetched.push(url);
      const hit = routes.find(([re]) => re.test(url));
      const r = hit ? hit[1] : { code: 404, body: '' };
      return { getResponseCode: () => r.code, getContentText: () => r.body || '',
        getHeaders: () => (r.location ? { Location: r.location } : {}) };
    },
  };
  return { state: gs.postingState(link), why: gs.removedWhy, fetched };
}
const SHELL = '<html><head><title>Data Analyst - Fenwick</title></head><body><div id="app"></div>'
  + '<script>window.i18n={"gone":"This job is no longer available"}</script></body></html>';

test('a page that says it cannot find the position is removed', () => {
  const r = judgeAt('https://jobs.example-ats.example/Fenwick/Careers/jobs/501', [[/./, { code: 200,
    body: '<h1>Fenwick</h1><p>We apologize for the inconvenience, but we cannot find this position. Please view our current openings.</p>' }]]);
  assert.equal(r.state, 'removed');
  assert.match(r.why, /cannot find this position/);
});

test("a live page's \"Can't find the job you're looking for?\" is not a removal", () => {
  const r = judgeAt('https://jobs.example-ats.example/Fenwick/Careers/jobs/502', [[/./, { code: 200,
    body: '<h1>Data Analyst</h1><h2>Responsibilities</h2><p>Build reports.</p>'
      + "<aside>Can't find the job you're looking for? Join our talent community.</aside>" }]]);
  assert.equal(r.state, 'live');
});

test('Workable: asked through its API, live when the job is there and removed on 404', () => {
  const link = 'https://apply.workable.com/fenwick-analytics/j/A1B2C3D4E5/';
  let r = judgeAt(link, [[/\/api\/v1\/accounts\/fenwick-analytics\/jobs\/A1B2C3D4E5$/,
    { code: 200, body: JSON.stringify({ id: 42, shortcode: 'A1B2C3D4E5', title: 'Data Analyst' }) }]]);
  assert.equal(r.state, 'live');
  assert.equal(r.fetched.length, 1);
  r = judgeAt(link, [[/\/api\//, { code: 404, body: '{"error":"Not found"}' }]]);
  assert.equal(r.state, 'removed');
  r = judgeAt(link, [[/\/api\//, { code: 429, body: '' }]]);
  assert.equal(r.state, 'unknown');
});

test('BambooHR: asked through its API, removed when the job no longer exists', () => {
  const link = 'https://fenwick.bamboohr.com/careers/110';
  let r = judgeAt(link, [[/\/careers\/110\/detail$/,
    { code: 200, body: JSON.stringify({ meta: {}, result: { jobOpening: { id: '110', jobOpeningName: 'Data Analyst' } } }) }]]);
  assert.equal(r.state, 'live');
  r = judgeAt(link, [[/\/careers\/110\/detail$/,
    { code: 404, body: '{"type":"not_found","details":"Looks like the id you provided doesn\'t exist."}' }]]);
  assert.equal(r.state, 'removed');
});

test('iCIMS: the iframe view is read, since the plain page has no job text', () => {
  const link = 'https://careers-harborline.icims.com/jobs/7788/data-analyst/job?mobile=false&width=1540';
  const r = judgeAt(link, [
    [/\/jobs\/7788\/job\?in_iframe=1$/, { code: 200, body: '<h1>Data Analyst</h1><h2>Requirements</h2><p>SQL.</p>' }],
    [/./, { code: 200, body: SHELL }],
  ]);
  assert.equal(r.state, 'live');
  assert.deepEqual(r.fetched, ['https://careers-harborline.icims.com/jobs/7788/job?in_iframe=1']);
});

const ULTI = 'https://recruiting.ultipro.com/HAR1001HARB/JobBoard/11111111-2222-3333-4444-555555555555/OpportunityDetail?opportunityId=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
test("UltiPro: the job's own data in the page means live", () => {
  const body = SHELL.replace('</body>', '<script>var opportunity = new US.Opportunity.CandidateOpportunityDetail({"Id":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","Title":"Data Analyst"});</script></body>');
  assert.equal(judgeAt(ULTI, [[/./, { code: 200, body }]]).state, 'live');
});

test("UltiPro: no job data is can't tell, never removed", () => {
  const r = judgeAt(ULTI, [[/./, { code: 200, body: '<html><body><p>You are using an unsupported browser.</p></body></html>' }]]);
  assert.equal(r.state, 'unreadable');
});

const ULTI_LIST = /\/JobBoard\/11111111-2222-3333-4444-555555555555\/JobBoardView\/LoadSearchResults$/;
const NO_DATA = { code: 200, body: '<html><body><p>You are using an unsupported browser.</p></body></html>' };
const board = (ids, total = ids.length) => ({ code: 200, body: JSON.stringify({ totalCount: total, opportunities: ids.map((Id) => ({ Id, Title: 'Some Job' })) }) });

test('UltiPro: no job data and the board does not list the job is removed', () => {
  const r = judgeAt(ULTI, [[ULTI_LIST, board(['99999999-0000-0000-0000-000000000001'])], [/./, NO_DATA]]);
  assert.equal(r.state, 'removed');
  assert.match(r.why, /UltiPro no longer lists the job/);
  assert.equal(r.fetched.length, 2);
});

test('UltiPro: no job data but the board lists the job is live', () => {
  const r = judgeAt(ULTI, [[ULTI_LIST, board(['AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE'])], [/./, NO_DATA]]);
  assert.equal(r.state, 'live');
});

test("UltiPro: a board with more jobs than one page holds, or a failed list, is can't tell", () => {
  assert.equal(judgeAt(ULTI, [[ULTI_LIST, board(['99999999-0000-0000-0000-000000000001'], 900)], [/./, NO_DATA]]).state, 'unreadable');
  assert.equal(judgeAt(ULTI, [[ULTI_LIST, { code: 403, body: '' }], [/./, NO_DATA]]).state, 'unreadable');
});

test('UltiPro: a page with the job data is live without asking the board', () => {
  const body = SHELL.replace('</body>', '<script>new US.Opportunity.CandidateOpportunityDetail({"Id":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"});</script></body>');
  const r = judgeAt(ULTI, [[/./, { code: 200, body }]]);
  assert.equal(r.state, 'live');
  assert.equal(r.fetched.length, 1);
});

// Dayforce: the job's data is far down a large page.
const DAYFORCE = 'https://jobs.dayforcehcm.com/en-US/fenwick/CANDIDATEPORTAL/jobs/4321';
test('Dayforce: the job data, even past the 300 KB read limit, means live', () => {
  const body = '<html><body><div id="__next"></div>' + 'x'.repeat(350000) + '<script>{"state":{"data":{"jobPostingId":4321,"jobTitle":"Data Analyst"}}}</script></body></html>';
  assert.equal(judgeAt(DAYFORCE, [[/./, { code: 200, body }]]).state, 'live');
});
test("Dayforce: 404 is removed; a page without the job's data is can't tell", () => {
  assert.equal(judgeAt(DAYFORCE, [[/./, { code: 404, body: '' }]]).state, 'removed');
  assert.equal(judgeAt(DAYFORCE, [[/./, { code: 200, body: '<script>{"jobPostingId":9999}</script>' }]]).state, 'unreadable');
});

// Paycom: the page title names a live job.
const PAYCOM = 'https://www.paycomonline.net/v4/ats/web.php/portal/ABCDEF0123456789ABCDEF0123456789/jobs/5555';
test('Paycom: a page titled with the job is live, "Loading..." is can\'t tell', () => {
  assert.equal(judgeAt(PAYCOM, [[/./, { code: 200, body: '<title>Data Analyst - Remote</title><body>You need to enable JavaScript to run this app.</body>' }]]).state, 'live');
  assert.equal(judgeAt(PAYCOM, [[/./, { code: 200, body: '<title>Loading...</title><body></body>' }]]).state, 'unreadable');
});

// Hirebridge: the apply link goes to sign-in, so the job-details page is read.
const HIREBRIDGE = 'https://recruit.hirebridge.com/v3/applicationv2/QuickApply.aspx?cid=1234&jid=56789';
const hbPage = (title) => `<html><body><span id="ctl00_pageContent_ctl00_jobtitle">${title}</span><p>Your First Name</p><p>Skills and qualifications</p></body></html>`;
test('Hirebridge: the apply link is checked through the job-details page; a filled title is live', () => {
  const r = judgeAt(HIREBRIDGE, [[/./, { code: 200, body: hbPage('Data Analyst') }]]);
  assert.equal(r.state, 'live');
  assert.deepEqual(r.fetched, ['https://recruit.hirebridge.com/v3/Jobs/JobDetails.aspx?cid=1234&jid=56789']);
});
test('Hirebridge: an empty job title is removed, even though the form text looks like a job', () => {
  const r = judgeAt(HIREBRIDGE, [[/./, { code: 200, body: hbPage('') }]]);
  assert.equal(r.state, 'removed');
  assert.match(r.why, /Hirebridge shows no job/);
});

// A company careers page with a Paycor (Newton) job built in.
const EMBED = 'https://www.quillmark.example/careers/jobs?gnk=job&gni=0123456789abcdef0123456789abcdef&lang=en';
const CAREERS = { code: 200, body: '<html><script>loadJobs("https://recruitingbypaycor.com/career/CareerHome.action?clientId=fedcba9876543210fedcba9876543210")</script></html>' };
const PAYCOR_JOB = /recruitingbypaycor\.com\/career\/JobIntroduction\.action\?clientId=fedcba9876543210fedcba9876543210&id=0123456789abcdef0123456789abcdef$/;
test("Paycor embed: the job is checked on Paycor's own page", () => {
  const r = judgeAt(EMBED, [[PAYCOR_JOB, { code: 200, body: '<h1>Data Analyst</h1><p>Responsibilities: build reports.</p>' }], [/quillmark/, CAREERS]]);
  assert.equal(r.state, 'live');
  assert.equal(r.fetched.length, 2);
});
test('Paycor embed: Paycor saying the job is no longer active is removed', () => {
  const r = judgeAt(EMBED, [[PAYCOR_JOB, { code: 200, body: '<p>Sorry, this job is no longer active.</p>' }], [/quillmark/, CAREERS]]);
  assert.equal(r.state, 'removed');
});

test('Lever: live from its API; an unlisted job (API 404) is checked on its job page', () => {
  const id = '0d1c2b3a-4f5e-4a6b-8c7d-9e0f1a2b3c4d';
  const link = 'https://jobs.lever.co/fenwick/' + id + '/apply';
  const API = new RegExp('api\\.lever\\.co/v0/postings/fenwick/' + id + '$');
  const PAGE = new RegExp('jobs\\.lever\\.co/fenwick/' + id + '$');
  let r = judgeAt(link, [[API, { code: 200, body: JSON.stringify({ id, text: 'Data Analyst' }) }]]);
  assert.equal(r.state, 'live');
  assert.equal(r.fetched.length, 1);
  // Unlisted: the API says 404, but the job page still shows the job.
  r = judgeAt(link, [[API, { code: 404, body: '{"ok":false}' }], [PAGE, { code: 200,
    body: '<h2>Data Analyst</h2><h3>Responsibilities</h3><p>Build reports.</p><a>Apply for this job</a>' }]]);
  assert.equal(r.state, 'live');
  assert.match(r.fetched[1], PAGE);  // the job page, not the /apply form
  // Gone: both say 404.
  r = judgeAt(link, [[API, { code: 404, body: '{"ok":false}' }], [PAGE, { code: 404, body: 'Not found' }]]);
  assert.equal(r.state, 'removed');
  assert.match(r.why, /page returned HTTP 404/);
});
