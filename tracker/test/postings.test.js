// postingState(): how a job board's reply turns into 'live', 'removed' or 'unknown'.
// UrlFetchApp is stubbed, so nothing is fetched.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript } = require('./harness');

function withReply(code, body) {
  const gs = loadScript();
  const urls = [];
  gs.UrlFetchApp = {
    fetch(url) {
      urls.push(url);
      return { getResponseCode: () => code, getContentText: () => JSON.stringify(body), getHeaders: () => ({}) };
    },
  };
  return { gs, urls };
}

const SR_LINK = 'https://jobs.smartrecruiters.com/Quillon/700000000000123-data-analyst';

test('SmartRecruiters: active job is live, via the public API', () => {
  const { gs, urls } = withReply(200, { id: '700000000000123', active: true });
  assert.equal(gs.postingState(SR_LINK), 'live');
  assert.equal(urls[0], 'https://api.smartrecruiters.com/v1/companies/Quillon/postings/700000000000123');
});

test('SmartRecruiters: expired job (200 with active: false) is removed', () => {
  const { gs } = withReply(200, { id: '700000000000123', active: false });
  assert.equal(gs.postingState(SR_LINK), 'removed');
  assert.match(gs.removedWhy, /no longer active/);
});

test('SmartRecruiters: no active field at all stays live', () => {
  const { gs } = withReply(200, { id: '700000000000123' });
  assert.equal(gs.postingState(SR_LINK), 'live');
});

test('SmartRecruiters: 404 is removed, 500 and a reply without an id are unknown', () => {
  assert.equal(withReply(404, {}).gs.postingState(SR_LINK), 'removed');
  assert.equal(withReply(500, {}).gs.postingState(SR_LINK), 'unknown');
  assert.equal(withReply(200, { message: 'x' }).gs.postingState(SR_LINK), 'unknown');
});

// A careers page with Greenhouse embedded: the page answers 200 either way, so the API decides.
const GH_EMBED_LINK = 'https://brightlane.com/careers?gh_jid=4400112233';
const GH_EMBED_PAGE = '<html><script src="https://boards.greenhouse.io/embed/job_board/js?for=brightlane"></script></html>';

function withPageAndApi(page, apiCode, apiBody) {
  const gs = loadScript();
  const urls = [];
  gs.UrlFetchApp = {
    fetch(url) {
      urls.push(url);
      const isApi = url.startsWith('https://boards-api.greenhouse.io/');
      const code = isApi ? apiCode : 200;
      const text = isApi ? JSON.stringify(apiBody) : page;
      return { getResponseCode: () => code, getContentText: () => text, getHeaders: () => ({}) };
    },
  };
  return { gs, urls };
}

test('Greenhouse embed: board name read from the page, removed job (API 404) is removed', () => {
  const { gs, urls } = withPageAndApi(GH_EMBED_PAGE, 404, {});
  assert.equal(gs.postingState(GH_EMBED_LINK), 'removed');
  assert.equal(urls[0], GH_EMBED_LINK);
  assert.equal(urls[1], 'https://boards-api.greenhouse.io/v1/boards/brightlane/jobs/4400112233');
  assert.match(gs.removedWhy, /HTTP 404/);
});

test('Greenhouse embed: open job is live, API error is unknown', () => {
  assert.equal(withPageAndApi(GH_EMBED_PAGE, 200, { id: 4400112233 }).gs.postingState(GH_EMBED_LINK), 'live');
  assert.equal(withPageAndApi(GH_EMBED_PAGE, 500, {}).gs.postingState(GH_EMBED_LINK), 'unknown');
});

test('Greenhouse embed: board name found with other query params and &amp;', () => {
  const page = '<iframe src="https://boards.greenhouse.io/embed/job_app?token=1&amp;for=acme-co&amp;b=x"></iframe>';
  const { gs, urls } = withPageAndApi(page, 200, { id: 1 });
  assert.equal(gs.postingState('https://acme.com/careers/?gh_jid=55'), 'live');
  assert.equal(urls[1], 'https://boards-api.greenhouse.io/v1/boards/acme-co/jobs/55');
});

test('Greenhouse embed: no board name on the page falls back to reading the page', () => {
  const { gs, urls } = withPageAndApi('<html>Careers: Data Analyst. Responsibilities: reporting.</html>', 404, {});
  assert.equal(gs.postingState(GH_EMBED_LINK), 'live');
  assert.ok(urls.every((u) => !u.includes('boards-api')));
});

test('Greenhouse links on greenhouse.io itself still use the direct API path', () => {
  const { gs, urls } = withPageAndApi('', 200, { id: 1234567003 });
  assert.equal(gs.postingState('https://job-boards.greenhouse.io/ridgewayco/jobs/1234567003?gh_jid=1234567003'), 'live');
  assert.deepEqual(urls, ['https://boards-api.greenhouse.io/v1/boards/ridgewayco/jobs/1234567003']);
});

// Workday: a taken-down job answers 403 "permission denied"; a search of the board confirms it.
const WD_LINK = 'https://tidewater.wd12.myworkdayjobs.com/en-US/Tidewater/job/Springfield%2C-IL/Data-Analyst_JR482/apply/autofillWithResume';
const WD_BOARD = 'https://tidewater.wd12.myworkdayjobs.com/wday/cxs/tidewater/Tidewater';

function withWorkday(jobCode, jobBody, searchCode, searchBody) {
  const gs = loadScript();
  const calls = [];
  gs.UrlFetchApp = {
    fetch(url, opts) {
      calls.push({ url, opts });
      const isSearch = url === WD_BOARD + '/jobs';
      const code = isSearch ? searchCode : jobCode;
      const text = typeof (isSearch ? searchBody : jobBody) === 'string' ? (isSearch ? searchBody : jobBody) : JSON.stringify(isSearch ? searchBody : jobBody);
      return { getResponseCode: () => code, getContentText: () => text, getHeaders: () => ({}) };
    },
  };
  return { gs, calls };
}

const S22 = { errorCode: 'S22', httpStatus: 403, message: 'permission denied' };

test('Workday: 403 plus a board search that finds nothing is removed', () => {
  const { gs, calls } = withWorkday(403, S22, 200, { total: 0, jobPostings: [] });
  assert.equal(gs.postingState(WD_LINK), 'removed');
  assert.match(gs.removedWhy, /no longer lists/);
  assert.equal(calls[0].url, WD_BOARD + '/job/Springfield%2C-IL/Data-Analyst_JR482');
  assert.equal(calls[1].url, WD_BOARD + '/jobs');
  assert.equal(calls[1].opts.method, 'post');
  assert.equal(JSON.parse(calls[1].opts.payload).searchText, 'JR482');
});

test('Workday: 403 but the search still lists the job is unknown, not removed', () => {
  const listed = { total: 1, jobPostings: [{ externalPath: '/job/Springfield-IL/Data-Analyst_JR482' }] };
  assert.equal(withWorkday(403, S22, 200, listed).gs.postingState(WD_LINK), 'unknown');
});

test('Workday: 403 and the search is blocked, fails or returns junk is unknown', () => {
  assert.equal(withWorkday(403, S22, 403, S22).gs.postingState(WD_LINK), 'unknown');
  assert.equal(withWorkday(403, S22, 500, {}).gs.postingState(WD_LINK), 'unknown');
  assert.equal(withWorkday(403, S22, 200, '<html>Just a moment...</html>').gs.postingState(WD_LINK), 'unknown');
  assert.equal(withWorkday(403, S22, 200, { jobPostings: [] }).gs.postingState(WD_LINK), 'unknown');
});

test('Workday: 403 and more hits than shown, none matching, is unknown', () => {
  const many = { total: 45, jobPostings: [{ externalPath: '/job/X/Other_JR1' }] };
  assert.equal(withWorkday(403, S22, 200, many).gs.postingState(WD_LINK), 'unknown');
});

test('Workday: requisition IDs with an underscore search by their last part', () => {
  const link = 'https://larkline.wd504.myworkdayjobs.com/External/job/Remote---US/Operations-Analyst_R26_00987?source=LinkedIn';
  const gs = loadScript();
  const calls = [];
  gs.UrlFetchApp = { fetch(url, opts) { calls.push({ url, opts });
    const search = url.endsWith('/jobs');
    return { getResponseCode: () => (search ? 200 : 403), getHeaders: () => ({}),
      getContentText: () => JSON.stringify(search ? { total: 0, jobPostings: [] } : S22) }; } };
  assert.equal(gs.postingState(link), 'removed');
  assert.equal(JSON.parse(calls[1].opts.payload).searchText, '00987');
});

test('Workday: live job (200) is live and makes no search; 404 is still removed', () => {
  const live = withWorkday(200, { jobPostingInfo: { canApply: true } }, 200, { total: 0, jobPostings: [] });
  assert.equal(live.gs.postingState(WD_LINK), 'live');
  assert.equal(live.calls.length, 1);
  assert.equal(withWorkday(404, {}, 200, {}).gs.postingState(WD_LINK), 'removed');
});

test('a 403 from other job boards is still unknown (no search)', () => {
  const { gs, urls } = withReply(403, {});
  assert.equal(gs.postingState(SR_LINK), 'unknown');
  assert.equal(urls.length, 1);
});

const SR_ONECLICK = 'https://jobs.smartrecruiters.com/oneclick-ui/company/Quillon/publication/0a1b2c3d-1111-2222-3333-444455556666?dcr_ci=Quillon';

test('SmartRecruiters one-click link: asked through the API by its publication id', () => {
  const { gs, urls } = withReply(200, { id: '700000000000123', uuid: '0a1b2c3d-1111-2222-3333-444455556666', active: true });
  assert.equal(gs.postingState(SR_ONECLICK), 'live');
  assert.deepEqual(urls, ['https://api.smartrecruiters.com/v1/companies/Quillon/postings/0a1b2c3d-1111-2222-3333-444455556666']);
});

test('SmartRecruiters one-click link: an expired job is removed, not unknown', () => {
  const { gs } = withReply(200, { id: '700000000000123', active: false });
  assert.equal(gs.postingState(SR_ONECLICK), 'removed');
  assert.match(gs.removedWhy, /no longer active/);
});
