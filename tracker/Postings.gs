// checkPostings(): whether saved posting links have been taken down, through job-board APIs or the page itself.
// Part of the tracker script; files load in the order listed in .clasp.example.json (filePushOrder).

// ---------- posting checks ----------

var REMOVED_TEXT = /no longer (available|accepting|open|active)|job (posting )?(is )?not found|position (has been|is) (filled|closed)|posting (has been |is )?(closed|removed|expired)|this job (has )?(expired|closed)|job you are (looking for|trying to)|can(not|'t|’t) find (this|that) (job|position|posting|opening)/i;
// Wording only a job description has. A page whose visible text has none of it is a shell that
// loads the job with JavaScript, so it can't say whether the job is still up.
var JOB_TEXT = /responsibilit|qualifications|requirements|what you.ll (do|bring)|about (the|this) (role|job|position)|duties|job description|skills/i;

// Links checked per run, and at most this many per job site per run (all Workday
// tenants count as one site, all Greenhouse boards as one, and so on).
var POSTING_BATCH = 6;
var MAX_PER_SITE = 2;

// One "removed" answer isn't enough: career sites answer 404 or 410 for a job that's back hours later. The status
// changes only when a second check says so too, on a later day and at least this many hours away on the clock, so
// a site that refreshes its listings at the same time every night can't fool both checks.
var CONFIRM_HOURS_APART = 8;
function postingNow() { return new Date(); }  // its own function so tests can set the time

// first: { date: 'yyyy-MM-dd', hour: 0-23 } of the first "removed" answer.
function canConfirm(first, today, hour) {
  var gap = Math.abs(hour - first.hour);
  return today > first.date && Math.min(gap, 24 - gap) >= CONFIRM_HOURS_APART;
}

function checkPostings() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  loadColumns(sheet);
  if (!COL['Posting Link']) return;
  var last = sheet.getLastRow();
  if (last < 2) return;

  var props = PropertiesService.getScriptProperties();
  var now = postingNow();
  var today = Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  var hour = Number(Utilities.formatDate(now, Session.getScriptTimeZone(), 'H'));
  var checked = JSON.parse(props.getProperty('POSTINGS_CHECKED') || '{}');  // url -> last check date
  var maybe = JSON.parse(props.getProperty('POSTINGS_MAYBE') || '{}');  // url -> first "removed" answer, not confirmed yet

  var links = sheet.getRange(2, COL['Posting Link'], last - 1, 1).getValues();
  var statuses = sheet.getRange(2, COL['Status'], last - 1, 1).getValues();
  var due = [], current = {};
  links.forEach(function (l, i) {
    var url = String(l[0]).trim();
    var status = String(statuses[i][0]).trim();
    // "NA" in the link means you checked it yourself and the posting was gone.
    // Only Applied rows change; Rejected and anything else stay as they are. No request is made.
    if (/^n\/?a$/i.test(url)) {
      if (status === 'Applied') markRemoved(sheet, i + 2, 'Posting Link set to NA');
      return;
    }
    if (!/^https?:\/\//.test(url) || status !== 'Applied') return;
    if (/^https?:\/\/([a-z]+\.)?linkedin\.com\//i.test(url)) {  // never fetched
      showCheck(sheet, i + 2, LINKEDIN_CHECK);
      return;
    }
    current[url] = true;
    if (maybe[url] && !canConfirm(maybe[url], today, hour)) return;  // too soon for the second check
    if (checked[url] !== today) due.push({ row: i + 2, url: url, last: checked[url] || '' });
  });

  // Least recently checked first; never-checked links go first of all.
  due.sort(function (a, b) { return a.last < b.last ? -1 : a.last > b.last ? 1 : a.row - b.row; });
  var perSite = {}, done = 0, confirmed = [];
  for (var k = 0; k < due.length && done < POSTING_BATCH; k++) {
    var site = siteOf(due[k].url);
    if ((perSite[site] || 0) >= MAX_PER_SITE) continue;
    perSite[site] = (perSite[site] || 0) + 1;
    done++;
    var url = due[k].url;
    var state = postingState(url);
    var words = CHECK_WORDS[state] || state;
    if (state === 'removed') {
      // The same link can be on two rows, so ask canConfirm again: a first answer from this run doesn't count.
      if (maybe[url] && canConfirm(maybe[url], today, hour)) {
        markRemoved(sheet, due[k].row, 'posting check (' + site + '): ' + removedWhy + ' (confirmed by a second check)');
        confirmed.push(url);
      } else {
        maybe[url] = maybe[url] || { date: today, hour: hour };
        words = 'maybe removed: ' + removedWhy + ' (not confirmed; checked again another day)';
      }
    } else if (state === 'live') {
      delete maybe[url];
    } else if (maybe[url]) {
      words = 'maybe removed, not confirmed: ' + words;
    }
    showCheck(sheet, due[k].row, stamp(now) + ' → ' + words);
    checked[url] = today;  // 'unknown' counts as checked too, so a blocked site isn't retried today
  }

  // Forget links no longer on the sheet (or no longer Applied) so the record stays small.
  // A confirmed link is forgotten too, so a row you set back to Applied starts over with two checks.
  Object.keys(checked).forEach(function (u) { if (!current[u]) delete checked[u]; });
  Object.keys(maybe).forEach(function (u) { if (!current[u]) delete maybe[u]; });
  confirmed.forEach(function (u) { delete maybe[u]; });
  props.setProperty('POSTINGS_MAYBE', JSON.stringify(maybe));
  props.setProperty('POSTINGS_CHECKED', JSON.stringify(checked));
}

// What the Posting Check column says. It only shows results: which links are due comes from
// POSTINGS_CHECKED and POSTINGS_MAYBE, so editing or clearing a cell changes nothing.
var CHECK_WORDS = {
  live: 'live',
  removed: 'removed',  // confirmed; a first answer reads "maybe removed"
  unknown: 'unknown (blocked or no clear answer; retried tomorrow)',
  unreadable: "can't tell (page loads but shows no job text; retried tomorrow)"
};
var LINKEDIN_CHECK = 'not checked (LinkedIn is never fetched)';
function showCheck(sheet, row, text) {
  if (!COL['Posting Check']) return;
  var cell = sheet.getRange(row, COL['Posting Check']);
  if (cell.getValue() !== text) cell.setValue(text);
}

function markRemoved(sheet, row, why) {
  var was = String(sheet.getRange(row, COL['Status']).getValue()).trim();
  sheet.getRange(row, COL['Status']).setValue('Posting removed');
  recordChange(sheet, row, 'Posting removed', why, was);
  setDate(sheet.getRange(row, COL['Last Update']), new Date());
}

// "acme.wd5.myworkdayjobs.com" -> "myworkdayjobs.com", "job-boards.greenhouse.io" -> "greenhouse.io"
function siteOf(url) {
  var host = (url.match(/^https?:\/\/([^\/?#:]+)/i) || ['', ''])[1].toLowerCase();
  return host.split('.').slice(-2).join('.');
}

// Pause between links so no site sees a burst of requests.
var PAUSE_MS = 1500;
// Sent with every request so sites can see what this is. No browser disguise.
var USER_AGENT = 'job-tracker-posting-check (personal Google Apps Script; one request per saved job per day)';
// A redirect to a bot check rather than the job itself. Seeing one means 'unknown', never 'removed'.
var CHALLENGE = /just a moment\.\.\.|cf-chl|challenge-platform|attention required|captcha|verify you are (a )?human|access denied|are you a robot|px-captcha|unusual traffic/i;
// What a bot-check page says to the reader. Tested on the page's visible text only: real job
// pages carry reCAPTCHA on their apply form and a CDN's background bot-check script in their HTML,
// and matching those marked every such job 'unknown' every day. "captcha" alone isn't enough,
// because forms often show "protected by reCAPTCHA".
var CHALLENGE_TEXT = /just a moment\.\.\.|attention required|checking (if the site connection is secure|your browser)|(verify|confirm) (that )?you are (a )?human|are you a robot|unusual traffic|access denied|enable javascript and cookies to continue|press (&|and) hold/i;

// The words a reader sees: no scripts, styles, comments or tags.
function visibleText(html) {
  return html.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(script|style|template)\b[\s\S]*$/i, ' ')  // one cut off by the 300 KB read limit
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');
}

// Why postingState last answered 'removed', for the Status cell note.
var removedWhy = '';
function removed(why) { removedWhy = why; return 'removed'; }

// Returns 'removed', 'live', 'unknown' or 'unreadable'. Only a clear signal counts as removed;
// timeouts, server errors, blocks and bot checks are 'unknown', a page with no job text on it
// is 'unreadable', and neither changes anything.
function postingState(url) {
  var path = url.replace(/[?#].*$/, '');
  var m;

  // LinkedIn blocks automated visits and its terms forbid them: never fetch it.
  if (/^https?:\/\/([a-z]+\.)?linkedin\.com\//i.test(url)) return 'unknown';

  // Job boards with public APIs meant for programs. Removed jobs come back 404.
  if ((m = path.match(/^https:\/\/([^.]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^\/]+)\/job\/(.+?)(?:\/apply.*)?$/))) {
    var wdBoard = 'https://' + m[1] + '.' + m[2] + '.myworkdayjobs.com/wday/cxs/' + m[1] + '/' + m[3];
    var wdJob = m[4];
    // A taken-down Workday job answers 403 "permission denied", not 404, so a 403 is
    // only trusted once a search of the company's own board also can't find the job.
    return apiState(wdBoard + '/job/' + wdJob,
      function (json) { return json.jobPostingInfo ? (json.jobPostingInfo.canApply === false ? removed('Workday says it no longer takes applications') : 'live') : 'unknown'; },
      false,
      function () { return workdayListed(wdBoard, wdJob) === false ? removed('Workday no longer lists the job on its board') : 'unknown'; });
  }
  if ((m = path.match(/^https:\/\/(?:job-boards|boards)\.greenhouse\.io\/([^\/]+)\/jobs\/(\d+)/))) {
    return apiState('https://boards-api.greenhouse.io/v1/boards/' + m[1] + '/jobs/' + m[2],
      function (json) { return json.id ? 'live' : 'unknown'; });
  }
  if ((m = path.match(/^https:\/\/jobs\.lever\.co\/([^\/]+)\/([0-9a-f-]{36})/))) {
    // An unlisted Lever job (taken off the company's board but still taking applications at its link) is
    // missing from the API too, so when the API can't confirm the job, read the job page below: it answers
    // 404 only once the job is really gone.
    var lever = apiState('https://api.lever.co/v0/postings/' + m[1] + '/' + m[2],
      function (json) { return json.id ? 'live' : 'unknown'; }, true);
    if (lever !== 'unknown') return lever;
    url = 'https://jobs.lever.co/' + m[1] + '/' + m[2];  // the job page, not its /apply form
  }
  // Two link forms: "jobs.smartrecruiters.com/Company/7440001-title" and the one-click apply page,
  // "jobs.smartrecruiters.com/oneclick-ui/company/Company/publication/<uuid>". The API takes either id, and
  // the one-click page itself answers 403 to programs, so it must go through the API.
  if ((m = path.match(/^https:\/\/jobs\.smartrecruiters\.com\/oneclick-ui\/company\/([^\/]+)\/publication\/([0-9a-f-]{36})/i)) ||
      (m = path.match(/^https:\/\/jobs\.smartrecruiters\.com\/([^\/]+)\/(\d+)/))) {
    // An expired SmartRecruiters job still comes back 200 with its full ad, only with active: false.
    return apiState('https://api.smartrecruiters.com/v1/companies/' + m[1] + '/postings/' + m[2],
      function (json) {
        if (!json.id) return 'unknown';
        return json.active === false ? removed('SmartRecruiters says the job is no longer active') : 'live';
      });
  }
  if ((m = path.match(/^https:\/\/jobs\.ashbyhq\.com\/([^\/]+)\/([0-9a-f-]{36})/))) {
    // Ashby lists a company's open jobs; a removed job is simply missing from the list.
    // An unknown company (404) is 'unknown', since the board may have been renamed.
    var id = m[2];
    return apiState('https://api.ashbyhq.com/posting-api/job-board/' + m[1],
      function (json) {
        if (!json.jobs || !json.jobs.length) return 'unknown';
        return json.jobs.some(function (j) { return j.id === id; }) ? 'live' : removed('job is no longer on the Ashby board');
      }, true);
  }

  if ((m = path.match(/^https:\/\/apply\.workable\.com\/([^\/]+)\/j\/([A-Za-z0-9]+)/))) {
    return apiState('https://apply.workable.com/api/v1/accounts/' + m[1] + '/jobs/' + m[2],
      function (json) { return json.shortcode || json.id ? 'live' : 'unknown'; });
  }
  if ((m = path.match(/^https:\/\/([a-z0-9-]+)\.bamboohr\.com\/careers\/(\d+)/))) {
    // The job page is built in the browser; a removed job's link just sends you to the jobs list.
    return apiState('https://' + m[1] + '.bamboohr.com/careers/' + m[2] + '/detail',
      function (json) { return json.result && json.result.jobOpening ? 'live' : 'unknown'; });
  }
  // iCIMS shows the job text only in its iframe view; the plain page is an empty frame.
  if ((m = path.match(/^(https:\/\/[^\/]+\.icims\.com)\/jobs\/(\d+)/))) {
    url = m[1] + '/jobs/' + m[2] + '/job?in_iframe=1';
  }
  // Hirebridge's apply link sends programs to a sign-in page; its job-details page shows the job.
  if ((m = url.match(/^(https:\/\/recruit\.hirebridge\.com\/v3)\/applicationv2\/[a-z]+\.aspx\?(?=.*\bcid=(\d+))(?=.*\bjid=(\d+))/i))) {
    url = m[1] + '/Jobs/JobDetails.aspx?cid=' + m[2] + '&jid=' + m[3];
  }
  // A company careers page with a Paycor (Newton) job built in ("...?gnk=job&gni=<id>") looks the same whether or
  // not the job exists, so read the Paycor client ID from the page and check Paycor's own job page instead.
  if ((m = url.match(/[?&]gnk=job&gni=([0-9a-f]{32})/i)) && !/recruitingbypaycor\.com\//i.test(path)) {
    var client = paycorClientOf(url);
    if (client) url = 'https://recruitingbypaycor.com/career/JobIntroduction.action?clientId=' + client + '&id=' + m[1];
  }

  // A company careers page with Greenhouse embedded (e.g. brightlane.com/careers?gh_jid=123).
  // The page loads the same whether or not the job exists, so read the board name from it
  // and ask Greenhouse's API. Without a board name, fall through to the page check below.
  if ((m = url.match(/[?&]gh_jid=(\d+)/)) && !/greenhouse\.io\//i.test(path)) {
    var board = greenhouseBoardOf(url);
    if (board) {
      return apiState('https://boards-api.greenhouse.io/v1/boards/' + board + '/jobs/' + m[1],
        function (json) { return json.id ? 'live' : 'unknown'; });
    }
  }

  // Any other site: read the page itself, keeping its full address (some need the ?query).
  for (var hop = 0; hop < 5; hop++) {
    var res = fetchPolitely(url, 'text/html');
    if (!res) return 'unknown';
    var code = res.getResponseCode();
    if (code === 404 || code === 410) return removed('page returned HTTP ' + code);
    if (code >= 300 && code < 400) {
      var loc = res.getHeaders()['Location'] || res.getHeaders()['location'];
      if (!loc) return 'unknown';
      if (CHALLENGE.test(loc)) return 'unknown';
      // e.g. Paylocity -> /Recruiting/Jobs/JobNotFound, Greenhouse -> ?error=true
      if (/not.?found|error=true|expired|closed|unavailable/i.test(loc)) return removed('redirected to ' + clip(loc, 100));
      url = /^https?:/.test(loc) ? loc : url.match(/^https?:\/\/[^\/]+/)[0] + (loc.charAt(0) === '/' ? '' : '/') + loc;
      continue;
    }
    if (code !== 200) return 'unknown';  // 403, 429, 5xx: blocked or busy
    var text = res.getContentText().slice(0, 300000);
    // Phenom career sites (careers.<company>.com/us/en/job/<ID>/...) build the page in the browser and ship a
    // hidden "We're sorry… the job you are trying to apply for has been filled" block on every job page, live
    // or not, so their text can't be trusted. A removed job there answers 410 (caught above); a live one
    // carries its own "jobId" in the page data.
    if (/phApp\.ddo|phenompeople\.com/.test(text)) {
      var pid = url.match(/\/job\/([^\/?#]+)/);
      if (!pid) return 'unknown';
      var jid = decodeURIComponent(pid[1]).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp('"jobId"\\s*:\\s*"' + jid + '"', 'i').test(text) ? 'live' : 'unknown';
    }
    // Dayforce builds the page in the browser, but a live job's page carries its own data ("jobPostingId":21298).
    // A job that doesn't exist answers 404, caught above. The data sits near the end of a ~400 KB page, past the
    // 300 KB read limit, so this one reads the whole page.
    var dfid = url.match(/^https:\/\/jobs\.dayforcehcm\.com\/.*\/jobs\/(\d+)/i);
    if (dfid) return new RegExp('"jobPostingId"\\s*:\\s*"?' + dfid[1] + '\\b').test(res.getContentText()) ? 'live' : 'unreadable';
    // Paycom builds the page in the browser too: a live job's page is titled with the job ("Data Analyst -
    // Remote"); a page that only says "Loading..." can't say either way.
    if (/^https:\/\/www\.paycomonline\.net\/v4\/ats\//i.test(url)) {
      var ptitle = ((text.match(/<title[^>]*>([^<]*)/i) || [])[1] || '').trim();
      return ptitle && !/^loading/i.test(ptitle) ? 'live' : 'unreadable';
    }
    // Hirebridge's job page always carries a lot of form text, so read its job-title field: filled for a live job,
    // empty when the job ID shows nothing.
    if (/^https:\/\/recruit\.hirebridge\.com\/v3\/Jobs\/JobDetails\.aspx/i.test(url)) {
      var htitle = text.match(/id="[^"]*_jobtitle"[^>]*>([^<]*)</i);
      if (!htitle) return 'unreadable';
      return htitle[1].trim() ? 'live' : removed('Hirebridge shows no job at this link');
    }
    // UltiPro builds the page in the browser from the job's data, which a live job's page carries. Without it
    // the page alone can't say either way (it may only be telling an unknown browser it isn't supported), so
    // ask the job board for its open jobs, the same list its own search page loads.
    var uid = url.match(/recruiting\.ultipro\.com\/.*[?&]opportunityId=([0-9a-f-]{36})/i);
    if (uid) {
      if (new RegExp('CandidateOpportunityDetail\\(\\{"Id":"' + uid[1] + '"', 'i').test(text)) return 'live';
      var listed = ultiproListed(url, uid[1]);
      return listed === true ? 'live' : listed === false ? removed('UltiPro no longer lists the job on its board') : 'unreadable';
    }
    // Visible text only: sites keep "job not found" messages in their scripts for when they're needed.
    var seen = visibleText(text);
    if (CHALLENGE_TEXT.test(seen)) return 'unknown';
    var hit = seen.match(REMOVED_TEXT);
    if (hit) return removed('page said "' + hit[0] + '"');
    return JOB_TEXT.test(seen) ? 'live' : 'unreadable';
  }
  return 'unknown';
}

// The Greenhouse board name an embedding page loads ("...embed/job_board/js?for=brightlane"), or ''.
function greenhouseBoardOf(url) {
  var res = fetchPolitely(url, 'text/html');
  if (!res || res.getResponseCode() !== 200) return '';
  var m = res.getContentText().slice(0, 300000)
    .match(/greenhouse\.io\/embed\/job_(?:board(?:\/js)?|app)\?[^"'\s<>]*?\bfor=([A-Za-z0-9_-]+)/i);
  return m ? m[1] : '';
}

// Searches a Workday board ("https://x.wd5.myworkdayjobs.com/wday/cxs/x/Site") for a job by its
// requisition ID (the part after the last "_" in "Title_JR482"). true if the job is listed,
// false if the search worked and it isn't, null if the search can't tell (blocked, error, too many hits).
function workdayListed(board, job) {
  var last = decodeURIComponent(job.split('/').pop());
  var req = last.slice(last.lastIndexOf('_') + 1);
  if (!req) return null;
  var res = fetchPolitely(board + '/jobs', 'application/json',
    { limit: 20, offset: 0, searchText: req, appliedFacets: {} });
  if (!res || res.getResponseCode() !== 200) return null;
  var json;
  try { json = JSON.parse(res.getContentText()); } catch (e) { return null; }
  if (typeof json.total !== 'number' || !Array.isArray(json.jobPostings)) return null;
  var found = json.jobPostings.some(function (p) {
    return decodeURIComponent(String(p.externalPath || '').split('/').pop()) === last;
  });
  if (found) return true;
  return json.total > json.jobPostings.length ? null : false;  // more hits than shown: can't be sure
}

// The Paycor (Newton) client ID a careers page loads its jobs with ("...clientId=8a78...", 32 hex), or ''.
function paycorClientOf(url) {
  var res = fetchPolitely(url, 'text/html');
  if (!res || res.getResponseCode() !== 200) return '';
  var m = res.getContentText().slice(0, 300000).match(/\bclientId["']?\s*[=:]\s*["']?([0-9a-f]{32})\b/i);
  return m ? m[1] : '';
}

// Whether an UltiPro board ("https://recruiting.ultipro.com/<tenant>/JobBoard/<board id>/...") lists a job
// among its open ones. true if listed, false if the list loaded whole and the job isn't in it, null if the
// list can't tell (blocked, an error, or more jobs than one page holds).
var ULTIPRO_PAGE = 500;
function ultiproListed(url, opportunityId) {
  var b = url.match(/^(https:\/\/recruiting\.ultipro\.com\/[^\/]+\/JobBoard\/[0-9a-f-]{36})\//i);
  if (!b) return null;
  var res = fetchPolitely(b[1] + '/JobBoardView/LoadSearchResults', 'application/json', { opportunitySearch: {
    Top: ULTIPRO_PAGE, Skip: 0, QueryString: '', Filters: [],
    OrderBy: [{ Value: 'postedDateDesc', PropertyName: 'PostedDate', Ascending: false }] } });
  if (!res || res.getResponseCode() !== 200) return null;
  var json;
  try { json = JSON.parse(res.getContentText()); } catch (e) { return null; }
  if (!Array.isArray(json.opportunities) || typeof json.totalCount !== 'number') return null;
  var id = opportunityId.toLowerCase();
  if (json.opportunities.some(function (o) { return String(o.Id || '').toLowerCase() === id; })) return true;
  return json.totalCount > json.opportunities.length ? null : false;
}

// Fetches a job-board API. A 404 means removed, unless notFoundIsUnknown is set.
// A 403 is 'unknown' (likely blocked), unless onForbidden is given to decide it.
function apiState(apiUrl, judge, notFoundIsUnknown, onForbidden) {
  var res = fetchPolitely(apiUrl, 'application/json');
  if (!res) return 'unknown';
  var code = res.getResponseCode();
  if (code === 404 || code === 410) return notFoundIsUnknown ? 'unknown' : removed('job board API returned HTTP ' + code);
  if (code === 403 && onForbidden) return onForbidden();
  if (code !== 200) return 'unknown';
  try { return judge(JSON.parse(res.getContentText())); } catch (e) { return 'unknown'; }
}

// GET, or POST with a JSON body when one is given.
function fetchPolitely(url, accept, jsonBody) {
  Utilities.sleep(PAUSE_MS);
  var opts = { muteHttpExceptions: true, followRedirects: false,
    headers: { 'User-Agent': USER_AGENT, 'Accept': accept } };
  if (jsonBody) {
    opts.method = 'post';
    opts.contentType = 'application/json';
    opts.payload = JSON.stringify(jsonBody);
  }
  try { return UrlFetchApp.fetch(url, opts); } catch (e) { return null; }
}
