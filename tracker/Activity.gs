// The Activity tab and onEdit logging: every status change, and corrections you make to what the script filled.
// Part of the tracker script; files load in the order listed in .clasp.example.json (filePushOrder).

// ---------- corrections (how often the script gets company and role wrong) ----------
// Each Company or Role the script fills gets a note: what it wrote, where from (the email patterns or the Claude
// review), whether the row was saved for review, and (on Company) the trimmed, redacted email. When you change
// such a cell, onEdit logs it in the Activity tab, by "you", with the email that caused it: each one is an error
// the script made, ready to become an eval case.
//
// onEdit is a simple trigger: Sheets runs it only for edits a person makes, never for this script's own writes
// or for Claude's (they go through the Sheets API), so only your edits are logged by it.
var TRACKED = ['Company', 'Role'];
var FILLED = 'Filled by script';
var CORRECTED = 'Corrected by you';

// The note on a cell the script filled. `email` only on Company; a Role correction takes it from there.
function markFilled(sheet, row, field, value, source, flagged, email) {
  if (!COL[field] || !value) return;
  sheet.getRange(row, COL[field]).setNote(FILLED + ' (' + source + (flagged ? ', saved for review' : '') + ') on ' +
    stamp(new Date()) + '\nValue: ' + value + (email ? '\n\n' + email : ''));
}

// { source, flagged, value, corrected, email } from such a note, or null for any other note (or none).
function parseFilled(note) {
  var lines = String(note || '').split('\n');
  var head = lines[0].match(/^Filled by script \((.+?)(, saved for review)?\) on /);
  if (!head || lines[1].indexOf('Value: ') !== 0) return null;
  var corrected = (lines[2] || '').indexOf(CORRECTED) === 0;
  var rest = lines.slice(corrected ? 3 : 2).join('\n').replace(/^\n+/, '');
  return { source: head[1], flagged: !!head[2], value: lines[1].slice(7), corrected: corrected, email: rest, lines: lines };
}

function onEdit(e) {
  // Never let bookkeeping get in the way of typing.
  try { logStatusEdits(e.range, e.oldValue); } catch (err) { Logger.log('logStatusEdits failed: ' + err); }
  try { logCorrections(e.range); } catch (err) { Logger.log('logCorrections failed: ' + err); }
  try { resortOnDateEdit(e.range); } catch (err) { Logger.log('resortOnDateEdit failed: ' + err); }
}

// A Date Applied you type or fix moves its row into place, as if the script had added it.
function resortOnDateEdit(range) {
  var sheet = range.getSheet();
  if (sheet.getName() !== SHEET_NAME) return;
  loadColumns(sheet);
  var col = COL['Date Applied'];
  var left = range.getColumn(), right = left + range.getNumColumns() - 1;
  if (!col || col < left || col > right || range.getRow() + range.getNumRows() - 1 < 2) return;
  sortByDate(sheet);
}

function logCorrections(range) {
  var sheet = range.getSheet();
  if (sheet.getName() !== SHEET_NAME) return 0;
  loadColumns(sheet);
  var top = Math.max(range.getRow(), 2), bottom = Math.min(range.getRow() + range.getNumRows() - 1, sheet.getLastRow());
  var left = range.getColumn(), right = left + range.getNumColumns() - 1;
  var log = [];
  for (var r = top; r <= bottom && r < top + 500; r++) {
    TRACKED.forEach(function (field) {
      var c = COL[field];
      if (!c || c < left || c > right) return;
      var cell = sheet.getRange(r, c);
      var fill = parseFilled(cell.getNote());
      if (!fill || fill.corrected) return;  // not filled by the script, or already counted
      var now = String(cell.getValue() || '').trim();
      // Clearing a cell isn't a correction; a change only in spacing isn't either.
      if (!now || now.replace(/\s+/g, ' ') === fill.value.replace(/\s+/g, ' ')) return;
      var email = fill.email || (parseFilled(sheet.getRange(r, COL['Company']).getNote()) || {}).email || '';
      var company = String(sheet.getRange(r, COL['Company']).getValue() || '').trim();
      var role = COL['Role'] ? String(sheet.getRange(r, COL['Role']).getValue() || '').trim() : '';
      log.push([new Date(), company, role, field + ': ' + fill.value + ' → ' + now, 'you',
        'corrected what the script filled (' + fill.source + (fill.flagged ? ', saved for review' : ', not saved for review') + ')', email]);
      // Counted once: a second edit of the same cell isn't a second error.
      var lines = fill.lines.slice(0, 2).concat([CORRECTED + ' on ' + stamp(new Date()) + ': ' + now], fill.lines.slice(2));
      cell.setNote(lines.join('\n'));
    });
  }
  if (!log.length) return 0;
  logActivity(sheet, log);
  return log.length;
}

// A Status you change by hand (Interviewing, Withdrawn, a fix): logged by "you". Sheets gives the old value only
// for a single-cell edit, so a paste over several rows logs just the new value.
function logStatusEdits(range, oldValue) {
  var sheet = range.getSheet();
  if (sheet.getName() !== SHEET_NAME) return 0;
  loadColumns(sheet);
  var c = COL['Status'], left = range.getColumn(), right = left + range.getNumColumns() - 1;
  if (!c || c < left || c > right) return 0;
  var single = range.getNumRows() === 1 && range.getNumColumns() === 1;
  var top = Math.max(range.getRow(), 2), bottom = Math.min(range.getRow() + range.getNumRows() - 1, sheet.getLastRow());
  var log = [];
  for (var r = top; r <= bottom && r < top + 500; r++) {
    var now = cellText(sheet, r, 'Status');
    var was = single && oldValue !== undefined && oldValue !== null ? String(oldValue).trim() : '';
    if (now === was) continue;
    log.push([new Date(), cellText(sheet, r, 'Company'), cellText(sheet, r, 'Role'),
      (was ? was + ' ' : '') + '→ ' + (now || '(cleared)'), 'you', 'edited in the sheet', '']);
  }
  logActivity(sheet, log);
  return log.length;
}

// ---------- Activity tab ----------
// One line per change, newest first: when, the job, what changed, what did it (email, posting check, Claude review,
// script, you, or Claude for a fix it makes through the Sheets connector), why, and for a correction of yours the
// email the wrong value came from. Created on first use and filled from each row's Status note (its last NOTE_LINES
// changes), so the history starts with what the sheet already knew. Only the newest ACTIVITY_MAX lines are kept.
var ACTIVITY_SHEET = 'Activity';
var ACTIVITY_HEADERS = ['When', 'Company', 'Role', 'Change', 'By', 'Why', 'Email'];
var ACTIVITY_MAX = 2000;
var WHEN_FORMAT = 'M/d/yyyy h:mm am/pm';

// `lines` in the order they happened; the newest ends up on top.
function logActivity(sheet, lines) {
  if (!lines || !lines.length) return;
  var out = activitySheet(sheet.getParent());
  lines = lines.map(function (l) { return l.map(function (v) { return v instanceof Date ? v : notFormula(clip(v, 4000)); }); });
  writeActivity(out, lines.slice().reverse());
}

// Puts `lines` (newest first) right under the headers, then trims the oldest past ACTIVITY_MAX.
function writeActivity(out, lines) {
  out.insertRowsBefore(2, lines.length);
  var range = out.getRange(2, 1, lines.length, ACTIVITY_HEADERS.length);
  range.setValues(lines);
  range.setFontWeight('normal');
  out.getRange(2, 1, lines.length, 1).setNumberFormat(WHEN_FORMAT);
  var extra = out.getLastRow() - 1 - ACTIVITY_MAX;
  if (extra > 0) out.deleteRows(ACTIVITY_MAX + 2, extra);
}

function activitySheet(ss) {
  var out = ss.getSheetByName(ACTIVITY_SHEET);
  if (out) return out;
  out = ss.insertSheet(ACTIVITY_SHEET);
  out.appendRow(ACTIVITY_HEADERS);
  out.appendRow(ACTIVITY_HEADERS.map(function () { return ''; }));  // a row to insert before, removed below
  out.getRange(1, 1, 1, ACTIVITY_HEADERS.length).setFontWeight('bold');
  out.setFrozenRows(1);
  var apps = ss.getSheetByName(SHEET_NAME);
  var seed = apps ? historyFromNotes(apps) : [];
  if (seed.length) writeActivity(out, seed);
  out.deleteRows(out.getLastRow(), 1);
  return out;
}

// Each row's Status note holds its last changes, newest first: "12/3/2026 2:04 PM → Rejected (email …)".
// The line below each one is the status it changed from. Returns them all, newest first.
function historyFromNotes(sheet) {
  loadColumns(sheet);
  var n = sheet.getLastRow() - 1;
  if (!COL['Status'] || n < 1) return [];
  var notes = sheet.getRange(2, COL['Status'], n, 1).getNotes();
  var out = [];
  for (var i = 0; i < n; i++) {
    var lines = String(notes[i][0] || '').split('\n').map(function (l) { return l.match(/^(.+?) → (.+?) \((.*)\)$/); });
    for (var k = 0; k < lines.length; k++) {
      var m = lines[k];
      if (!m) continue;
      var prev = lines[k + 1];
      var when = new Date(m[1]);
      var change = prev ? prev[2] + ' → ' + m[2] : (/\[new row/.test(m[3]) ? 'new row: ' : '→ ') + m[2];
      out.push([isNaN(when.getTime()) ? m[1] : when, cellText(sheet, i + 2, 'Company'), cellText(sheet, i + 2, 'Role'),
        change, whoDid(m[3]), m[3], '']);
    }
  }
  var t = function (l) { return l[0] instanceof Date ? l[0].getTime() : 0; };
  return out.sort(function (a, b) { return t(b) - t(a); }).slice(0, ACTIVITY_MAX);
}
