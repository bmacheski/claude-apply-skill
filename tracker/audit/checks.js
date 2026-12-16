// Fixed checks for the Activity tab: patterns that mean the tracker probably got a change wrong.
// No AI here: each rule is plain code with a test, so it gives the same answer every time.
// The evening audit task (a Claude scheduled task) runs these first, then reads the lines no rule settled.

// Senders that send mail for many employers (applicant tracking systems): their address says nothing about the company.
const SHARED_SENDERS = /^(greenhouse|greenhouse-mail|myworkday|myworkdayjobs|workday|lever|hire|ashbyhq|ashby|smartrecruiters|icims|jobvite|rippling|bamboohr|workable|paylocity|ultipro|ukg|successfactors|taleo|oraclecloud|breezy|breezyhr|jazzhr|applytojob|dayforce|adp|paycom|paycor|recruitee|teamtailor|pinpointhq|jazz|indeed|linkedin|ziprecruiter|glassdoor|gmail|googlemail|outlook|hotmail|yahoo|icloud|aol|proton|protonmail)$/;

// A subject that acknowledges an application rather than turning it down.
const CONFIRMATION = /\b(application (received|submitted|confirmation|confirmed)|thanks? (you )?for (applying|your application|submitting)|we('ve| have) received your application|received your application)\b/i;
// Words that make a confirmation-looking subject a real update after all ("Application received - update").
const UPDATE_WORDS = /\b(update|status|decision|regarding|unfortunately|not (selected|moving))\b/i;

// Subject wording of a real update, for job emails the sync read but changed nothing for.
const REJECTION_WORDS = /\b(unfortunately|regret|not (be )?(moving|selected|proceeding|advancing)|other candidates|decided (not to|to (move|pursue|proceed) with))\b/i;
const INTERVIEW_WORDS = /\b(interview|phone screen|schedule (a|your|time)|next steps|your availability)\b/i;

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Company words worth matching on: "F-W (Fenwick Works)" -> ["fw", "fenwick", "works"].
const LEGAL = /^(inc|llc|ltd|corp|co|pa|pc|pllc|the|group|company|and)$/;
function words(company) {
  return String(company || '').split(/[\s(),/]+/).map(norm).filter((w) => w.length >= 2 && !LEGAL.test(w));
}
// Does `text` plausibly refer to `company`? Either contains the other, or shares a distinctive word.
function sameCompany(company, text) {
  const a = norm(company), b = norm(text);
  if (!a || !b) return true;  // nothing to compare: no mismatch
  if (a.includes(b) || b.includes(a)) return true;
  return words(company).some((w) => w.length >= 3 && b.includes(w)) || words(text).some((w) => w.length >= 3 && a.includes(w));
}

// "email 12/12/2026 1:07 PM from Acme Talent: "Subject" [new row]" -> { sender, subject }.
function parseEmailWhy(why) {
  const m = String(why || '').match(/^email .+? from (.+?): "(.*)"(?: \[[^\]]*\])?$/);
  return m ? { sender: m[1], subject: m[2] } : null;
}
// "talent@harborline.com" -> "harborline"; "no-reply@us.greenhouse-mail.io" -> "greenhouse-mail". A display name -> ''.
function senderLabel(sender) {
  const at = String(sender || '').match(/@([^\s>]+)/);
  if (!at) return '';
  const parts = at[1].toLowerCase().split('.');
  return parts.length >= 2 ? parts[parts.length - 2] : parts[0];
}
// "Update about your application to Harborline" -> "Harborline". Only "to/at/with": "for" is usually the role.
function companyInSubject(subject) {
  const m = String(subject || '').match(/\b(?:application|applying|applied|interest)\s+(?:to|at|with)\s+(?:the\s+)?([A-Z][^!?.:|"]*?)(?:\s+(?:for|-|–)\s+.*)?[!?.]?$/);
  return m ? m[1].trim() : '';
}

// Activity rows (header first) -> one object per line, with its sheet row number.
function readActivity(values) {
  const [head, ...rows] = values;
  const col = (name) => head.indexOf(name);
  const c = { when: col('When'), company: col('Company'), role: col('Role'), change: col('Change'), by: col('By'), why: col('Why'), check: col('Check') };
  return rows.map((r, i) => ({
    row: i + 2,
    when: r[c.when] || '', company: r[c.company] || '', role: r[c.role] || '',
    change: r[c.change] || '', by: r[c.by] || '', why: r[c.why] || '',
    check: c.check >= 0 ? r[c.check] || '' : '',
  }));
}

function toStatus(change) { const m = String(change).match(/(?:→|:)\s*([^→]+)$/); return m ? m[1].trim() : ''; }
function fromStatus(change) { const m = String(change).match(/^(.+?)\s*→/); return m ? m[1].trim() : ''; }

// One line -> the rules it breaks: [{ rule, reason }].
// `me`: the applicant's own names (from profile.md), so an email they sent isn't read as one from an employer.
function checkLine(line, { me = [] } = {}) {
  const out = [];
  const from = fromStatus(line.change), to = toStatus(line.change);
  if (from && to && from === to && !/^new row/.test(line.change)) {
    out.push({ rule: 'same-status', reason: `changed from ${from} to ${to}: nothing changed, so the row likely carried another job's history` });
  }
  const email = line.by === 'email' ? parseEmailWhy(line.why) : null;
  // An email the sync skipped or changed nothing for, whose subject reads like an update it should have acted on.
  const quiet = String(line.change).match(/^(skipped|no change) \((?:email read as ([^,)]+))?/);
  if (quiet && email) {
    const readAs = quiet[2] || '';
    if (REJECTION_WORDS.test(email.subject) && readAs !== 'Rejected') {
      out.push({ rule: 'missed-update', reason: `the subject reads like a rejection, but the email ${quiet[1] === 'skipped' ? 'was skipped' : 'changed nothing'}: "${email.subject}"` });
    } else if (INTERVIEW_WORDS.test(email.subject) && !/^(Interview\?|Interviewing|Rejected)$/.test(readAs)) {
      out.push({ rule: 'missed-update', reason: `the subject reads like an interview request, but the email ${quiet[1] === 'skipped' ? 'was skipped' : 'changed nothing'}: "${email.subject}"` });
    }
  }
  if (email && me.some((n) => norm(n) && (norm(email.sender) === norm(n) || norm(line.company) === norm(n)))) {
    out.push({ rule: 'from-me', reason: `the email is one you sent (${email.sender}), not one from an employer` });
  } else if (email) {
    if (to === 'Rejected' && CONFIRMATION.test(email.subject) && !UPDATE_WORDS.test(email.subject)) {
      out.push({ rule: 'confirmation-as-rejection', reason: `marked Rejected from an email whose subject reads like a confirmation: "${email.subject}"` });
    }
    const named = companyInSubject(email.subject);
    if (named && !sameCompany(line.company, named)) {
      out.push({ rule: 'other-company', reason: `the email is about ${named}, not ${line.company}` });
    } else {
      const label = senderLabel(email.sender);
      if (label && !SHARED_SENDERS.test(label) && !sameCompany(line.company, label)) {
        out.push({ rule: 'other-company', reason: `the email came from ${label}, which doesn't match ${line.company}` });
      }
    }
  }
  return out;
}

// Lines that were undone later: a status that went X -> Y and then back Y -> X for the same job.
// These are mistakes already found and fixed; counting them shows how often the tracker gets one wrong.
function findReversals(lines) {
  const out = [];
  // Oldest first, so "later" means further down this list.
  const byJob = {};
  lines.slice().reverse().forEach((l) => {
    const key = norm(l.company) + '|' + norm(l.role);
    (byJob[key] = byJob[key] || []).push(l);
  });
  Object.values(byJob).forEach((jobLines) => {
    jobLines.forEach((l, i) => {
      const to = toStatus(l.change), from = fromStatus(l.change);
      if (!to) return;
      const undo = jobLines.slice(i + 1).find((n) => toStatus(n.change) === from && fromStatus(n.change) === to);
      // A status the email sync set and then a person or Claude put back: the first change was the mistake.
      if (from && undo && /^(Claude|you)$/.test(undo.by)) {
        out.push({ row: l.row, rule: 'undone-later', reason: `undone on ${undo.when} by ${undo.by}: ${undo.why}`.slice(0, 300) });
      }
      // A new row whose status the sync later had to put back ("→ Rejected" then "Rejected → Applied").
      if (!from && /^(Claude|you)$/.test((jobLines.slice(i + 1).find((n) => fromStatus(n.change) === to) || {}).by || '')) {
        const fix = jobLines.slice(i + 1).find((n) => fromStatus(n.change) === to);
        out.push({ row: l.row, rule: 'undone-later', reason: `undone on ${fix.when} by ${fix.by}: ${fix.why}`.slice(0, 300) });
      }
    });
  });
  return out;
}

// A new row whose role is already in the tracker under another company: often an email about a job you have,
// filed under the wrong name. `known` is [{ company, role }] from the Activity lines and the Applications tab.
function duplicateRole(line, known) {
  if (!/^new row/.test(line.change) || norm(line.role).length < 6) return null;
  // Common titles ("Software Engineer III") repeat across employers: when the email itself names this company,
  // the row is backed by it.
  const email = parseEmailWhy(line.why);
  if (email && words(line.company).some((w) => w.length >= 3 && norm(email.subject + ' ' + email.sender).includes(w))) return null;
  const other = known.find((k) => norm(k.role) === norm(line.role) && !sameCompany(k.company, line.company));
  return other ? { rule: 'duplicate-role', reason: `${other.company} already has the role "${line.role}": this may be the same job under the wrong company` } : null;
}

// Applications rows (header first) -> [{ company, role }].
function readApplications(values) {
  if (!values || !values.length) return [];
  const [head, ...rows] = values;
  const c = head.indexOf('Company'), r = head.indexOf('Role');
  return c < 0 || r < 0 ? [] : rows.map((row) => ({ company: row[c] || '', role: row[r] || '' }));
}

// Every line -> { flags, corrected, unflagged, stats }. `onlyUnchecked` skips lines that already have a Check value.
// `applications`: the Applications tab's values, optional. `me`: the applicant's own names, optional.
function audit(activityValues, { onlyUnchecked = true, applications = null, me = [] } = {}) {
  const lines = readActivity(activityValues);
  const known = lines.map((l) => ({ company: l.company, role: l.role })).concat(readApplications(applications));
  const reversals = findReversals(lines);
  const undone = new Map(reversals.map((r) => [r.row, r]));
  const flags = [], corrected = [], unflagged = [];
  for (const l of lines) {
    // A line undone later is a corrected mistake, even if it was flagged before the fix.
    if (undone.has(l.row) && !/^✓ corrected/.test(l.check)) { corrected.push({ ...pick(l), ...undone.get(l.row) }); continue; }
    if (onlyUnchecked && l.check) continue;
    if (undone.has(l.row)) continue;
    // Changes Claude or you made by hand are the corrections themselves, not something to check.
    if (/^(Claude|you)$/.test(l.by)) continue;
    const hits = checkLine(l, { me });
    const dup = duplicateRole(l, known);
    if (dup) hits.push(dup);
    if (hits.length) flags.push({ ...pick(l), rules: hits.map((h) => h.rule), reason: hits.map((h) => h.reason).join('; ') });
    else unflagged.push(pick(l));
  }
  const automatic = lines.filter((l) => !/^(Claude|you)$/.test(l.by));
  return {
    flags, corrected, unflagged,
    stats: {
      lines: lines.length,
      automaticChanges: automatic.length,
      correctedMistakes: reversals.length,
      newFlags: flags.length,
    },
  };
}
function pick(l) { return { row: l.row, when: l.when, company: l.company, role: l.role, change: l.change, by: l.by, why: l.why }; }

module.exports = { audit, checkLine, duplicateRole, findReversals, readActivity, parseEmailWhy, senderLabel, companyInSubject, sameCompany };
