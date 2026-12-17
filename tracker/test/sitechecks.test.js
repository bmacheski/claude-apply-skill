// postingState() on job sites whose pages are built by JavaScript, so their visible text can't say whether
// the job is up: Workable and BambooHR are asked through their APIs, iCIMS through its iframe view, and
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
