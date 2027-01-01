/**
 * Job application tracker (Google Sheet version, no web app).
 *
 * The tracker is the "Applications" tab of the "Job Applications" Sheet.
 * /apply adds rows through Claude's Google Sheets connector.
 *
 * syncEmails() runs hourly on weekdays. It first adds the Gmail label "Jobs" to new mail from hiring systems or
 * with job phrases (labelJobSiteMail, built from JOB_SITE_LIST and JOB_PHRASES) and to new inbox mail that names a
 * company already in the sheet (labelTrackedMail), then reads ONLY mail with that label and updates each
 * application's Status. Adding that label is the only change it makes to mail; it never sends or deletes any.
 *
 * checkPostings() runs at the end of each syncEmails() run, so rejections from email are recorded
 * first and those rows are skipped. Each run checks a small batch of Posting Links (each link at most
 * once a day, at most 2 per job site per run) and sets Status to "Posting removed" when the job has been
 * taken down. Only rows whose Status is "Applied" are checked.
 * A Posting Link of "NA" means you found the posting gone yourself: Applied rows become "Posting removed".
 * If the sheet has a "Posting Check" column, each check writes its time and result there
 * (live / removed / unknown / can't tell), and LinkedIn links say they're never checked.
 *
 * Every status change, by the script, the Claude review or you, is logged in the Activity tab, newest first:
 * when, which job, what changed, what did it and why. onEdit() adds your own edits there: a Status you change,
 * and a Company or Role the script filled that you correct (with the email it came from).
 *
 * The script is split into files by part (Main, Labeling, Review, Claude, Parse, Messages, Activity, Postings),
 * loaded in the order of filePushOrder in .clasp.example.json.
 *
 * First install and updates: see SETUP.md (clasp, or each .gs file by hand in that order), then run setup() once.
 */

var SHEET_NAME = 'Applications';
var JOBS_LABEL = 'Jobs';
var HEADERS = ['Date Applied', 'Company', 'Role', 'Status', 'Posting Link', 'Location', 'Expected Salary', 'Posted Salary', 'Last Update', 'Last Change', 'Review Text', 'Posting Check'];
// Column numbers are read from the sheet's header row, so columns can be moved or added freely.
var COL = {};
function loadColumns(sheet) {
  COL = {};
  sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].forEach(function (h, i) {
    COL[String(h).trim()] = i + 1;
  });
  ['Company', 'Status', 'Last Update'].forEach(function (h) {
    if (!COL[h]) throw new Error('Missing column header: ' + h);
  });
}

// Higher rank wins; a status is never downgraded. Anything you type by hand
// that isn't listed here (Offer, Withdrawn, ...) is treated as final.
// "Interviewing" (set by hand for now) sits above Interview?, so another interview email leaves it alone, and below
// Rejected, so a rejection after the interviews is still recorded.
// "Needs review" sits below Applied: it means "not known yet", so a review answer or a later email saying
// Applied replaces it (when they were equal, an accepted "Applied" answer left the row at Needs review).
// "Posting removed" sits between Applied and Interview?, so a later interview or rejection email still wins.
var RANK = { 'Needs review': 0.5, 'Applied': 1, 'Posting removed': 1.5, 'Interview?': 2, 'Interviewing': 2.5, 'Rejected': 3 };

var REJECTED = /unfortunately|not (be )?moving forward|move forward with other|decided to (pursue|proceed|move forward) with (other|another)|not (been )?selected|no longer (being )?considered|position has been filled|(role|position|job|opening|requisition) (has been|was|is now|is) (filled|closed)|no longer (considering|accepting|reviewing) (additional |new |further |any )?(applications|applicants|candidates)|will not be proceeding|not to proceed|regret to inform|(move|moving|go|going) (forward )?in a different direction|did not see a match|(is|was) not a (match|fit)|not (be )?a fit for|other candidates whose|decided not to move forward|will not be moving|pursue other candidates|won['’]?t be (advancing|moving forward|proceeding)|not (be )?advancing|(decided|chosen|elected) to (go|move ahead|proceed) with (another|other|a different)/i;

// Confirmations carry rejection-sounding boilerplate that decides nothing: "If you are not selected, we'll keep
// your resume on file", "You will receive an email if you are no longer being considered", "Unfortunately, we are
// unable to respond to every applicant individually". rejected() reads each sentence or bullet only up to its first
// condition ("if", "unless", "should you"…), drops ones that only say they can't reply, then looks for a rejection.
var CONDITION = /\b(if|unless|whether|in the event|in case|should (you|we|your|there))\b/i;
var CANT_REPLY = /\b(unable|not able|cannot|can['’]?t|can not)( to)? (personally |individually )?(respond|reply|answer|contact|get back|provide (status|individual|personal|feedback|updates))/i;
function rejected(text) {
  var kept = text.split(/(?<=[.!?;])\s+|\s+[-•*–—]\s+|\n/).map(function (s) {
    if (CANT_REPLY.test(s)) return '';
    var c = s.search(CONDITION);
    return c < 0 ? s : s.slice(0, c);
  }).join(' . ');
  return REJECTED.test(kept);
}
var INTERVIEW = /schedule (an? |a time|time)|availability (for|to)|phone screen|set up (a|an) (call|interview)|invite you to (an? )?interview|next round|available for (an? )?(quick |brief |short )?(technical |phone |video |virtual )?(interview|call|chat|conversation)|times? (that )?works? for (an? )?(quick |brief |short )?(call|chat|interview|conversation)|next step[^.\n]{0,80}(assessment|challenge|exercise)|(please|like you to) (complete|take) (the|a|an|our|this) [\w -]{0,30}(assessment|challenge|exercise)/i;
// Confirmations promise an interview only if you're picked: "If your qualifications match our requirements, we will
// contact you to schedule an initial interview." interviewRequest() drops each sentence or bullet that makes the
// interview depend on being selected (qualifications that match, being shortlisted, moving forward) before looking
// for an interview request. "If you are interested, please share your availability" is a real request and is kept.
var IF_SELECTED = /\b(if|should|once|when|in the event)\b[^.!?]{0,80}\b((qualifications?|background|experience|skills|profile|candidacy|application)\b[^.!?]{0,40}\b(match|meets?|aligns?|fits?)|(are|is|be|get|been) (selected|shortlisted|chosen)|(advance|move forward|moving forward|progress)\b|(a )?(good |strong )?(fit|match) for)/i;
function interviewRequest(text) {
  var kept = text.split(/(?<=[.!?;])\s+|\s+[-•*–—]\s+|\n/).filter(function (s) { return !IF_SELECTED.test(s); }).join(' . ');
  return INTERVIEW.test(kept);
}
// Emails that are ignored entirely (no row, no review): reminders about an application you didn't finish
// (you stop applications that turn out not to be a good fit), notices that you've started one ("Thanks for
// starting your application"; the submitted application sends its own email), and account emails (sign-in links, email
// verification, verification codes, password setup and resets). A rejection or interview email always counts, whatever else it says; an
// account email that also confirms the application ("thanks for applying… verify your email") counts too. "Thank you
// for your interest" alone doesn't confirm one there: portals say it when they create your account, before you submit.
var INCOMPLETE = /(application|it)\b[^.]{0,80}\b(is|remains) (still |currently )?((listed|marked|showing|shown) )?(as )?incomplete|incomplete application|(finish|complete|resume|continue) your (job )?application|(haven't|have not|did not|didn't) (yet )?(finish|complete|submit)(ed)? your application|(you('ve| have)|you) (just )?started (your|an|a) (job )?application|for starting (your|an|a|the) (job )?application|(your|candidate) (candidate )?profile (is|remains) (still |currently )?incomplete|complete (the|your) (submittal|submission) process/i;
var ACCOUNT_ONLY = /sign-?in link|log ?in link|verify your (email|account)|(verification|security|one-time|login|sign-?in|access) (pass)?code|passcode|activate your account|reset your password|confirm your email|(create|set ?up|set) (a |your )?(new )?password|password set-?up/i;
var INTEREST = /thank(s| you) for your interest/gi;
function ignored(text) {
  if (rejected(text) || interviewRequest(text)) return false;
  return INCOMPLETE.test(text) || (ACCOUNT_ONLY.test(text) && !APPLIED.test(text.replace(INTEREST, ' ')));
}
// Mail that is never about a job application: volunteer work, which the tracker doesn't follow.
// Both lists are script properties (comma-separated), never this file, so the organizations stay out of the repo:
//   IGNORED_DOMAINS  sender domains, subdomains included ("volunteer.example" also matches mail.volunteer.example)
//   IGNORED_ORGS     organizations by name, in the sender or the email itself, since their mail can come through a
//                    hiring system's address rather than their own. "HarborSTEM" also matches "Harbor STEM".
function propertyList(name) {
  var raw = '';
  try { raw = PropertiesService.getScriptProperties().getProperty(name) || ''; } catch (e) { /* not set */ }
  return raw.split(/[,\n]/).map(function (s) { return s.trim(); }).filter(function (s) { return s.length >= 2; });
}
function ignoredDomain(address) {
  var domain = String(address || '').toLowerCase().split('@')[1] || '';
  return propertyList('IGNORED_DOMAINS').some(function (d) {
    d = d.toLowerCase().replace(/^@/, '');
    return domain === d || domain.slice(-(d.length + 1)) === '.' + d;
  });
}
function ignoredOrg(text) {
  return propertyList('IGNORED_ORGS').some(function (name) {
    // Words may be run together or spaced: a space is optional between words and where lower case meets upper.
    var pattern = name.split(/\s+/).map(function (word) {
      return word.split(/(?<=[a-z])(?=[A-Z])/).map(escapeRe).join(' ?');
    }).join(' ?');
    return new RegExp('(^|[^A-Za-z0-9])' + pattern + '(?![A-Za-z0-9])', 'i').test(text);
  });
}
function ignoredSender(m, text) {
  return ignoredDomain(senderAddress(m)) || ignoredOrg(m.getFrom() + '\n' + text);
}
// "successfully" may sit in the middle: "We have successfully received your application", "You have successfully applied".
var APPLIED = /thank(s| you) for (applying|your application|submitting)|application (has been |was )?(successfully )?(received|submitted)|(we('ve| have)|we) (successfully )?received your application|(you('ve| have)) successfully (applied|submitted)|thank(s| you) for your interest/i;

// Shared helpers, here because other files use them while loading (Apps Script loads files in order).
// A string as a literal pattern inside a RegExp.
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// ---------- setup ----------

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  }

  if (!GmailApp.getUserLabelByName(JOBS_LABEL)) GmailApp.createLabel(JOBS_LABEL);

  // The old web-app version stored a token here; it's no longer used.
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');

  ScriptApp.getProjectTriggers().forEach(function (t) {
    var fn = t.getHandlerFunction();
    if (fn === 'syncEmails' || fn === 'checkPostings') ScriptApp.deleteTrigger(t);
  });
  // checkPostings has no trigger of its own: syncEmails runs it after each email sync.
  ScriptApp.newTrigger('syncEmails').timeBased().everyHours(1).create();
  Logger.log('Setup done. syncEmails runs hourly on weekdays, then checks a small batch of posting links.');
}

// ---------- email sync ----------

function syncEmails() {
  // Skip Saturday/Sunday. LAST_SYNC isn't advanced, so Monday's first run catches any weekend mail.
  var day = new Date().getDay();
  if (day === 0 || day === 6) return;

  // One run at a time. The hourly trigger and a run you start from the editor would otherwise both read the same
  // LAST_SYNC and both add a row for the same new application. A run that finds the lock taken just skips: the
  // run holding it covers the same mail.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) { Logger.log('syncEmails: another run is in progress; skipping this one'); return; }
  try { syncLocked(); } finally { lock.releaseLock(); }
}

// Threads read per GmailApp.search call (Gmail allows up to 500; smaller pages keep each call cheap).
var SEARCH_PAGE = 100;
// A safety stop for searchAll(). Far above a normal hour of job mail; reaching it is logged, never silent.
var SEARCH_MAX = 1000;

// Every thread matching query, newest first, across as many pages as it takes (up to SEARCH_MAX).
// One call returns at most SEARCH_PAGE threads, and the ones left out are the oldest, so stopping at one page
// would skip the oldest new mail for good once LAST_SYNC moved past it.
function searchAll(query) {
  var all = [];
  for (var start = 0; start < SEARCH_MAX; start += SEARCH_PAGE) {
    var page = GmailApp.search(query, start, SEARCH_PAGE);
    all = all.concat(page);
    if (page.length < SEARCH_PAGE) return all;
  }
  Logger.log('searchAll: stopped at ' + SEARCH_MAX + ' threads for "' + query + '"; older matches were not read');
  return all;
}

// Apps Script ends a run at 6 minutes, mid-email if need be. The sync stops starting new work at 4.5 minutes,
// so a slow run (a backlog after a weekend, a slow Claude reply) ends cleanly and the next one picks up where it left.
var TIME_BUDGET_MS = 4.5 * 60 * 1000;
var RUN_START = 0;
// Only the sync sets RUN_START; anything run on its own (reviewWithClaude from the editor) is never out of time.
function outOfTime() { return RUN_START > 0 && Date.now() - RUN_START > TIME_BUDGET_MS; }

// Handles messages (oldest first) until done or out of time, then records how far it got. Returns true when every
// message was handled. Stopping early saves LAST_SYNC as one second before the last email handled (Gmail's after: may
// leave out that second itself), plus the IDs of the emails handled from then on (SYNC_DONE), so the next run starts there and skips those: no email is
// handled twice (no duplicate Activity lines) and none is skipped.
function handleNewMail(sheet, messages, started) {
  var props = PropertiesService.getScriptProperties();
  var done = {};
  try { done = JSON.parse(props.getProperty('SYNC_DONE') || '{}'); } catch (e) { done = {}; }
  var cutoff = null;
  for (var i = 0; i < messages.length; i++) {
    var m = messages[i], id = m.getId(), sec = Math.floor(m.getDate().getTime() / 1000);
    if (done[id]) { cutoff = sec; continue; }
    if (outOfTime()) break;
    try { handleMessage(sheet, m); } finally { ACTIVITY_EMAIL = ''; }
    done[id] = sec;
    cutoff = sec;
  }
  if (i === messages.length) {
    props.setProperty('LAST_SYNC', String(started));
    props.deleteProperty('SYNC_DONE');
    return true;
  }
  var keep = {};
  Object.keys(done).forEach(function (k) { if (cutoff !== null && done[k] >= cutoff - 1) keep[k] = done[k]; });
  if (cutoff !== null) props.setProperty('LAST_SYNC', String(cutoff - 1));
  props.setProperty('SYNC_DONE', JSON.stringify(keep));
  Logger.log('syncEmails: out of time after ' + i + ' of ' + messages.length + ' emails; the next run continues');
  return false;
}

function syncLocked() {
  RUN_START = Date.now();
  var props = PropertiesService.getScriptProperties();
  var since = Number(props.getProperty('LAST_SYNC')) || Math.floor(Date.now() / 1000) - 30 * 86400;
  var started = Math.floor(Date.now() / 1000);

  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  loadColumns(sheet);
  // First add the Jobs label: to new mail from hiring systems or with job phrases (the Jobs filter), then to inbox mail
  // from companies already in the sheet, so job mail the filter misses counts too.
  // Only labeling caches the Company column (it writes no rows); everything below reads the sheet fresh, because
  // your own edits can re-sort it mid-run (onEdit) and a stale row number would update the wrong application.
  var labeled = [];
  try { labeled = labelJobSiteMail(since); } catch (e) { Logger.log('labelJobSiteMail failed: ' + e); }
  try { labeled = labeled.concat(labelTrackedMail(sheet, since)); } catch (e) { Logger.log('labelTrackedMail failed: ' + e); }
  // in:anywhere includes Trash, so job mail you delete before the sync still counts.
  // Spam is skipped: real application mail rarely lands there, and scams and cold outreach do.
  var threads = searchAll('in:anywhere -in:spam label:' + JOBS_LABEL + ' after:' + since);
  // Threads labeled a moment ago may not be in the search results yet; add them, once each.
  var seen = {};
  threads.forEach(function (t) { seen[t.getId()] = true; });
  labeled.forEach(function (t) { if (!seen[t.getId()]) { seen[t.getId()] = true; threads.push(t); } });
  var messages = [];
  threads.forEach(function (t) {
    t.getMessages().forEach(function (m) {
      if (m.getDate().getTime() / 1000 >= since) messages.push(m);
    });
  });
  messages.sort(function (a, b) { return a.getDate() - b.getDate(); });
  // LAST_SYNC is saved before the Claude review, so a run that times out there doesn't read the same mail again.
  if (!handleNewMail(sheet, messages, started)) return;
  // With an API key set, emails saved for review are answered by Claude now (no tools; see reviewWithClaude), and
  // each answer goes through applyReview's checks straight away.
  if (!outOfTime()) {
    try { reviewWithClaude(sheet); } catch (e) { Logger.log('reviewWithClaude failed: ' + e); }
  }
  if (outOfTime()) return;
  // Rows corrected since they were added (by the review just now, or by hand) may have an earlier application email.
  try { fixAppliedDates(sheet); } catch (e) { Logger.log('fixAppliedDates failed: ' + e); }
  if (outOfTime()) return;

  // After statuses are up to date from email, check a few posting links.
  // A failure here never affects the email sync.
  try { checkPostings(); } catch (e) { Logger.log('checkPostings failed: ' + e); }
}
