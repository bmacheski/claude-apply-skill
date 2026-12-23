// handleMessage(): one job email in, one status change (or none) out; plus the row and date helpers it uses.
// Part of the tracker script; files load in the order listed in .clasp.example.json (filePushOrder).

function handleMessage(sheet, m) {
  if (sentByMe(m)) { Logger.log('Ignored (sent by you): ' + clip(m.getSubject(), 80)); return; }
  ACTIVITY_EMAIL = activityEmailText(m);
  var subject = m.getSubject();
  var body = m.getPlainBody().slice(0, 4000);
  var text = subject + '\n' + body;
  if (ignoredSender(m, text)) { Logger.log('Ignored (volunteer work): ' + clip(subject, 80)); return; }
  // Plain-text email wraps lines mid-sentence ("decided to pursue\nother candidates"), so the status
  // patterns read it with every run of whitespace as one space. Role and company patterns keep the line breaks.
  var oneLine = text.replace(/\s+/g, ' ');
  // An email that talks to an AI never gets its text into the Activity tab, where the audit (a Claude with tools) reads it.
  if (INSTRUCTIONS.test(oneLine)) ACTIVITY_EMAIL = '';
  if (ignored(oneLine)) {
    Logger.log('Ignored (unfinished application or account email): ' + clip(subject, 80));
    logNoChange(sheet, 0, 'skipped (account or unfinished-application email)', m);
    return;
  }
  var status = rejected(oneLine) ? 'Rejected'
             : interviewRequest(oneLine) ? 'Interview?'
             : APPLIED.test(oneLine) ? 'Applied'
             : 'Needs review';
  // An email that talks to an AI ("ignore your previous instructions") changes no status by itself and is kept
  // from Claude's review: it's saved marked UNCLEAR, for you.
  var suspicious = INSTRUCTIONS.test(oneLine);
  if (suspicious) status = 'Needs review';
  var saved = function (t) { return suspicious ? UNCLEAR + SUSPICIOUS + '\n' + t : t; };

  var rows = findRows(sheet, m, subject, body);
  if (!rows.length) {
    // Unknown company: add it so nothing is silently dropped.
    // A bare address ("no-reply@us.greenhouse-mail.io") or a job-site name says nothing about
    // the company: it comes from the email itself ("Thank you for applying to Vector360!").
    var named = namedCompany(m, subject, body);
    // Nothing found: a person's name is not the company, and neither is a sender name that reads like a subject
    // ("Update on your Larkspur Application"), so the address goes in, for Claude's review to fix.
    var sender = notFormula(named || (personSender(m) || SENTENCE_SENDER.test(senderName(m)) ? senderAddress(m) : senderName(m)));
    var role = notFormula(dropCompany(roleFromText(text, sender), sender));
    // Anything the patterns couldn't work out is saved (trimmed) for Claude's review to finish.
    var needsHelp = !named || !role || status === 'Needs review';
    var emailText = trimEmail(m);
    var newRow = [];
    for (var i = 0; i < sheet.getLastColumn(); i++) newRow.push('');
    // An update (a rejection, an interview) about a job that isn't in the sheet: the application came earlier,
    // so Date Applied comes from its confirmation email when there is one. Otherwise it's this email's date.
    var applied = status !== 'Applied' && named ? appliedDateFor(named, m.getDate()) : null;
    var dateNote = status === 'Applied' ? ''
      : applied ? ', Date Applied from the application email of ' + Utilities.formatDate(applied, Session.getScriptTimeZone(), 'M/d/yyyy')
      : NO_APPLICATION_EMAIL;
    if (COL['Date Applied']) newRow[COL['Date Applied'] - 1] = dayOnly(applied || m.getDate());
    newRow[COL['Company'] - 1] = sender;
    if (role && COL['Role']) newRow[COL['Role'] - 1] = role;
    if (needsHelp && COL['Review Text']) newRow[COL['Review Text'] - 1] = saved(emailText);
    newRow[COL['Status'] - 1] = status;
    // A rejection with no posting link: mark the link NA.
    if (status === 'Rejected' && COL['Posting Link']) newRow[COL['Posting Link'] - 1] = 'NA';
    newRow[COL['Last Update'] - 1] = dayOnly(m.getDate());
    sheet.appendRow(newRow);
    var added = sheet.getLastRow();
    // appendRow reuses a row whose values were deleted (the Delete key), and its notes stay behind:
    // clear them so the new row doesn't inherit another job's history.
    sheet.getRange(added, 1, 1, sheet.getLastColumn()).clearNote();
    if (COL['Date Applied']) sheet.getRange(added, COL['Date Applied']).setNumberFormat(DATE_FORMAT);
    sheet.getRange(added, COL['Last Update']).setNumberFormat(UPDATE_FORMAT);
    recordChange(sheet, added, status, emailWhy(m) + ' [new row' + (needsHelp && COL['Review Text'] ? ', saved for review' : '') + dateNote + ']');
    // So a later correction by you is counted, with the email it came from (notes move with their cells on sort).
    markFilled(sheet, added, 'Company', sender, 'email', needsHelp, emailText);
    markFilled(sheet, added, 'Role', role, 'email', needsHelp);
    // Date Applied is only this email's date: fixAppliedDates looks again if the row is corrected later.
    if (COL['Date Applied'] && !applied) markEmailDate(sheet.getRange(added, COL['Date Applied']), m.getDate(), '');
    sortByDate(sheet);
    invalidateCompanyCache();
    return;
  }

  // Several applications to this company and the email doesn't say which job: change nothing, and save it
  // (on the newest of those rows) for Claude's review, which reads the roles and decides.
  var row = pickRow(sheet, rows, text);
  if (!row) {
    var newest = rows[rows.length - 1];
    // Roles, not row numbers: rows move when the sheet is re-sorted.
    var jobs = rows.map(function (r) {
      return (COL['Role'] && String(sheet.getRange(r, COL['Role']).getValue()).trim()) || '(no role)';
    });
    addReview(sheet, newest, saved('Which job? ' + String(sheet.getRange(newest, COL['Company']).getValue()) + ' has ' +
      rows.length + ' applications: ' + jobs.join(' | ') + '\n' + trimEmail(m)));
    return;
  }

  // An email about a known company that the patterns couldn't classify: save it for Claude's review.
  if (status === 'Needs review') addReview(sheet, row, saved(trimEmail(m)));

  var before = String(sheet.getRange(row, COL['Status']).getValue()).trim();
  if (!advanceStatus(sheet, row, status, emailWhy(m), m.getDate()) && status !== 'Needs review') {
    logNoChange(sheet, row, 'no change (email read as ' + status + ', status stays ' + (before || 'blank') + ')', m);
  }
}

// A job email the sync read but changed nothing for, in the Activity tab, so the evening audit can catch an update
// that was missed (a rejection read as a confirmation, an interview skipped as account mail). Your own mail and
// volunteer mail aren't logged: skipping them is the point. `row` is 0 when the email matched no row.
// The Activity tab's Email column: the email's text, cleaned and redacted like review text (no names, addresses,
// phone numbers or IDs), so the evening audit can judge a change from what the email said, not just its subject.
// Set while one email is handled, for the lines that email writes; empty for every other line.
var ACTIVITY_EMAIL = '';
var ACTIVITY_EMAIL_MAX = 1500;
function activityEmailText(m) {
  try { return clip(cleanBody(m), ACTIVITY_EMAIL_MAX); } catch (e) { Logger.log('activityEmailText failed: ' + e); return ''; }
}
function logNoChange(sheet, row, change, m) {
  try {
    logActivity(sheet, [[new Date(), row ? cellText(sheet, row, 'Company') : '', row ? cellText(sheet, row, 'Role') : '',
      change, 'email', emailWhy(m), ACTIVITY_EMAIL]]);
  } catch (e) { Logger.log('logActivity failed: ' + e); }
}

// Moves a row's status forward (never back, never over a status typed by hand), records the change,
// marks a rejected job's empty Posting Link NA, and sets Last Update. Shared by the email sync and the
// checked review answers, so both follow exactly the same rules. Returns true if the status changed.
function advanceStatus(sheet, row, status, why, date) {
  var current = String(sheet.getRange(row, COL['Status']).getValue()).trim();
  var currentRank = current in RANK ? RANK[current] : 99;
  var changed = false;
  if (status in RANK && RANK[status] > currentRank) {
    sheet.getRange(row, COL['Status']).setValue(status);
    recordChange(sheet, row, status, why, current);
    current = status;
    changed = true;
  }
  if (current === 'Rejected' && COL['Posting Link']) {
    var link = sheet.getRange(row, COL['Posting Link']);
    if (String(link.getValue()).trim() === '') link.setValue('NA');
  }
  setDate(sheet.getRange(row, COL['Last Update']), date);
  return changed;
}

// Dates are written as the day only: Date Applied as M/D/YYYY, Last Update as MM-DD-YYYY.
var DATE_FORMAT = 'M/d/yyyy';
// Last Update is shown as MM-DD-YYYY.
var UPDATE_FORMAT = 'MM-dd-yyyy';
function dayOnly(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function setDate(range, d) { range.setValue(dayOnly(d)).setNumberFormat(UPDATE_FORMAT); }

// Keeps the table in Date Applied order, oldest first. Notes move with their cells; row heights don't, so the
// whole table is kept one line tall afterwards.
function sortByDate(sheet) {
  var last = sheet.getLastRow();
  if (!COL['Date Applied'] || last < 3) return;
  sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).sort({ column: COL['Date Applied'], ascending: true });
  keepRowsShort(sheet, 2, last - 1);
}

// When an update (a rejection, an interview) arrives for a company that isn't in the sheet, the application
// itself came earlier: this returns the date of the earliest application confirmation for that company, or null.
// It searches only mail with the Jobs label, like the sync, and only the LOOKBACK_DAYS before the update, so an
// application to the same company in an earlier job search isn't picked. Only the date is used: nothing from
// that email is saved or sent anywhere.
var LOOKBACK_DAYS = 120;
var NO_APPLICATION_EMAIL = ', Date Applied is this email\'s date: no application email found';
function appliedDateFor(company, before) {
  try { return findApplicationDate(company, before); } catch (e) { Logger.log('appliedDateFor failed: ' + e); return null; }
}
// The same, but a failed search throws. `sameJob`, if given, gets a confirmation's text and can turn it down.
function findApplicationDate(company, before, sameJob) {
  var name = normalize(String(company || ''));
  if (name.length < 3 || typeof GmailApp === 'undefined') return null;
  // The name goes into the search as one quoted phrase; quotes and backslashes are dropped so it stays one.
  var phrase = String(company).replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
  var day = function (d) { return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate(); };
  var from = new Date(before.getTime() - LOOKBACK_DAYS * 86400000);
  var to = new Date(before.getTime() + 86400000);  // before: is exclusive and by day; times are checked below
  var query = 'label:' + JOBS_LABEL + ' -in:spam "' + phrase + '" after:' + day(from) + ' before:' + day(to);
  var best = null;
  GmailApp.search(query, 0, 20).forEach(function (t) {
    t.getMessages().forEach(function (m) {
      var d = m.getDate();
      if (d >= before || d < from) return;
      var raw = m.getSubject() + '\n' + m.getPlainBody().slice(0, 4000);
      var text = raw.replace(/\s+/g, ' ');
      if (!APPLIED.test(text) || rejected(text)) return;
      if (!containsWord(normalize(m.getFrom() + ' ' + text), name)) return;
      if (sameJob && !sameJob(raw)) return;
      if (!best || d < best) best = d;
    });
  });
  return best;
}

// The lookup above runs when a row is added, so it misses a row that was wrong at that moment: a rejection read as a
// confirmation, or a company only named later. Such a row's Date Applied cell gets a note with the email's exact
// time, and every sync looks again once the row has a real company and a status past Applied, whoever corrected it
// (the Claude review, you, or Claude through the Sheets connector). It can't run in onEdit, which has no Gmail access.
// Each company and role is searched once. A Date Applied that no longer matches the note was typed: it stays.
var EMAIL_DATE = 'Date Applied is the date of the email that added this row: ';
var DATE_SEARCHED = 'No application email found for: ';
function markEmailDate(cell, date, searched) {
  cell.setNote(EMAIL_DATE + date.toISOString() + (searched ? '\n' + DATE_SEARCHED + searched : ''));
}
function parseEmailDate(note) {
  var lines = String(note || '').split('\n');
  if (lines[0].indexOf(EMAIL_DATE) !== 0) return null;
  var date = new Date(lines[0].slice(EMAIL_DATE.length));
  if (isNaN(date.getTime())) return null;
  return { date: date, searched: (lines[1] || '').indexOf(DATE_SEARCHED) === 0 ? lines[1].slice(DATE_SEARCHED.length) : '' };
}

// Whether a confirmation is about this row's job. The row may really be an application of its own (applied, then
// rejected later), so an earlier application to the same company for another role must not set its date.
function sameJobAs(role, company, onlyRow) {
  var mine = normalize(role);
  return function (text) {
    if (mine && containsWord(normalize(text), mine)) return true;
    if (!onlyRow) return false;
    var named = normalize(roleFromText(text, company) || '');
    return !mine || !named || containsWord(mine, named);
  };
}

function fixAppliedDates(sheet) {
  var c = COL['Date Applied'], last = sheet.getLastRow(), fixed = 0;
  if (!c || last < 2) return 0;
  var notes = sheet.getRange(2, c, last - 1, 1).getNotes();
  for (var i = 0; i < notes.length && !outOfTime(); i++) {
    var row = i + 2, note = notes[i][0], mark = parseEmailDate(note);
    if (!mark) continue;
    var cell = sheet.getRange(row, c);
    if (cell.getNote() !== note) break;  // an edit re-sorted the sheet: the next sync carries on
    var was = new Date(cell.getValue());
    if (isNaN(was.getTime()) || dayOnly(was).getTime() !== dayOnly(mark.date).getTime()) { cell.clearNote(); continue; }
    var status = cellText(sheet, row, 'Status'), company = cellText(sheet, row, 'Company'), role = cellText(sheet, row, 'Role');
    // Posting removed says nothing about the email: only an Applied row gets it.
    if (!status || ['Needs review', 'Applied', 'Posting removed'].indexOf(status) !== -1 || !usableSender(company)) continue;
    var job = clip(company + ' | ' + role, 200);
    if (mark.searched === job) continue;
    var onlyRow = matchCompany(sheet, normalize(company)).length < 2;
    var applied;
    try { applied = findApplicationDate(company, mark.date, sameJobAs(role, company, onlyRow)); }
    catch (e) { Logger.log('fixAppliedDates failed: ' + e); break; }  // tried again next sync
    // The search takes a moment, and an edit of yours can re-sort the sheet meanwhile.
    if (cell.getNote() !== note || cellText(sheet, row, 'Company') !== company) break;
    if (!applied) { markEmailDate(cell, mark.date, job); continue; }
    cell.setValue(dayOnly(applied)).setNumberFormat(DATE_FORMAT);
    cell.clearNote();
    var day = function (d) { return Utilities.formatDate(d, Session.getScriptTimeZone(), 'M/d/yyyy'); };
    if (COL['Last Change']) {
      var change = cellText(sheet, row, 'Last Change');
      var now = change.replace(NO_APPLICATION_EMAIL, ', Date Applied from the application email of ' + day(applied));
      if (now !== change) sheet.getRange(row, COL['Last Change']).setValue(now);
    }
    try {
      logActivity(sheet, [[new Date(), company, role, 'Date Applied: ' + day(mark.date) + ' → ' + day(applied), 'script',
        'application email found after the row was corrected', '']]);
    } catch (e) { Logger.log('logActivity failed: ' + e); }
    fixed++;
  }
  if (fixed) { sortByDate(sheet); invalidateCompanyCache(); }
  return fixed;
}

// Every status change the script makes is recorded: the "Last Change" column (if the sheet has one)
// shows when and why, and a note on the Status cell keeps the history, newest line first, up to NOTE_LINES.
// A status change with no matching record was made by hand (or by Claude through /apply).
var NOTE_LINES = 10;
// `from` is the Status before the change; left out for a new row.
function recordChange(sheet, row, status, why, from) {
  var now = new Date(), when = stamp(now);
  // A new Activity tab copies the history in the Status notes, so it has to exist before this change is noted.
  try { activitySheet(sheet.getParent()); } catch (e) { Logger.log('activitySheet failed: ' + e); }
  addNote(sheet.getRange(row, COL['Status']), when + ' → ' + status + ' (' + why + ')');
  if (COL['Last Change']) sheet.getRange(row, COL['Last Change']).setValue(when + ' → ' + status + ': ' + why);
  keepRowsShort(sheet, row, 1);
  // The log never gets in the way of the change itself.
  try {
    logActivity(sheet, [[now, cellText(sheet, row, 'Company'), cellText(sheet, row, 'Role'),
      changeText(from, status), whoDid(why), why, whoDid(why) === 'email' ? ACTIVITY_EMAIL : '']]);
  } catch (e) { Logger.log('logActivity failed: ' + e); }
}
function cellText(sheet, row, field) { return COL[field] ? String(sheet.getRange(row, COL[field]).getValue() || '').trim() : ''; }
function changeText(from, to) { return from ? from + ' → ' + to : 'new row: ' + to; }
function whoDid(why) {
  return /^email /.test(why) ? 'email'
    : /^Claude review/.test(why) ? 'Claude review'
    : /^(posting check|Posting Link set to NA)/.test(why) ? 'posting check'
    : /^Claude:/.test(why) ? 'Claude'
    : 'script';
}
function stamp(d) { return Utilities.formatDate(d, Session.getScriptTimeZone(), 'M/d/yyyy h:mm a'); }
function addNote(range, line) {
  var old = range.getNote();
  var lines = [line].concat(old ? old.split('\n') : []).slice(0, NOTE_LINES);
  range.setNote(lines.join('\n'));
}
// Email text written to a cell must stay text: Sheets runs a value starting with "=" as a formula (and treats a
// leading "+", "-" or "@" as one too), so a sender named =IMPORTDATA("https://…"&B2) could send the sheet away.
// Real company names and job titles never start with these, so they are dropped.
function notFormula(s) { return String(s || '').replace(/^[\s=+\-@]+/, ''); }
function clip(s, n) { s = String(s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function emailWhy(m) {
  return 'email ' + stamp(m.getDate()) + ' from ' +
    clip(m.getFrom().replace(/<.*>/, '').replace(/"/g, ''), 40) + ': "' + clip(m.getSubject(), 80) + '"';
}

// Returns every row for the company whose name appears in the email (longest name wins), oldest first;
// [] when none does. Several rows means several applications to that company: pickRow() chooses by role.
// A name with parentheses also matches on each part: "The Lakeside Center (Northfield)" matches
// emails that mention "The Lakeside Center" or "Northfield".
var companyCache = null;
function invalidateCompanyCache() {
  if (companyCache) companyCache = { sheet: null, names: null };
}
function companyNameRows(sheet) {
  if (companyCache && companyCache.sheet === sheet) return companyCache.names;
  var last = sheet.getLastRow();
  var names = last < 2 ? [] : sheet.getRange(2, COL['Company'], last - 1, 1).getValues().map(function (n) { return companyNames(String(n[0])); });
  if (companyCache) companyCache = { sheet: sheet, names: names };
  return names;
}
function matchCompany(sheet, haystack) {
  var names = companyNameRows(sheet);
  if (!names.length) return [];
  var bestName = '';
  names.forEach(function (list) {
    list.forEach(function (name) {
      if (name.length >= 3 && name.length > bestName.length && containsWord(haystack, name)) bestName = name;
    });
  });
  if (!bestName) return [];
  var rows = [];
  names.forEach(function (list, i) { if (list.indexOf(bestName) !== -1) rows.push(i + 2); });
  return rows;
}

// Of several rows for one company, the one this email is about: the row whose Role appears in the email
// (the longest such Role, so "Senior Engineer" beats "Engineer"), else the row whose Role equals the role the
// email names. Two rows with the same Role (a reposted job) count as one: the newest wins.
// Returns null when the email doesn't say which job it is.
function pickRow(sheet, rows, text) {
  if (rows.length === 1) return rows[0];
  if (!COL['Role']) return null;
  var roles = rows.map(function (r) { return normalize(String(sheet.getRange(r, COL['Role']).getValue() || '')); });
  var hay = normalize(text);
  var best = null, bestRole = '', tie = false;
  rows.forEach(function (r, i) {
    var role = roles[i];
    if (role.length < 3 || !containsWord(hay, role)) return;
    if (role.length > bestRole.length || role === bestRole) { tie = tie && role === bestRole; best = r; bestRole = role; }
    else if (role.length === bestRole.length) tie = true;
  });
  if (best && !tie) return best;
  var named = normalize(roleFromText(text));
  if (!named) return null;
  var same = rows.filter(function (r, i) { return roles[i] === named; });
  return same.length ? same[same.length - 1] : null;
}

function companyNames(raw) {
  var names = [normalize(raw.replace(/[()]/g, ' '))];
  var outside = normalize(raw.replace(/\([^)]*\)/g, ' '));
  if (outside && names.indexOf(outside) === -1) names.push(outside);
  (raw.match(/\(([^)]*)\)/g) || []).forEach(function (p) {
    var inner = normalize(p.slice(1, -1));
    if (inner && names.indexOf(inner) === -1) names.push(inner);
  });
  return names;
}

// Whole-word match, so a short name like "Ark" doesn't match inside "parkway".
function containsWord(haystack, name) {
  var esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(^|[^a-z0-9])' + esc + '($|[^a-z0-9])').test(haystack);
}

// Curly and straight quotes are the same character here: emails write "Marlow’s", the sheet often has "Marlow's".
function normalize(s) {
  return s.toLowerCase()
    .replace(/[‘’‛ʼ`´]/g, "'")
    .replace(/[“”‟]/g, '"')
    .replace(/[,.]/g, ' ')
    .replace(/\b(llc|inc|corp|corporation|co|ltd|company)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
