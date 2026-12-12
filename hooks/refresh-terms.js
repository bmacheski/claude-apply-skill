#!/usr/bin/env node
// Rewrites the tracker block of private-terms.txt from the Applications tab, so the pre-commit check knows
// every company you've applied to. Input on stdin: JSON rows [[company, postingLink, role], ...] (columns B, E
// and C; role is optional). For each row it adds the company's name and its short forms ("The Halden Group" ->
// "Halden Group", "Marlow Supply Company (MSC)" -> "Marlow Supply Company", "MSC"), the names the posting link
// uses ("quorvant" from quorvant.wd5.myworkdayjobs.com, "brackenridge" from job-boards.greenhouse.io/brackenridge),
// and the job title when it's distinctive enough to point back to the company (see roleTerms).
// Lines you add above the block are kept.
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'private-terms.txt');
const MARK = '# --- from the tracker (rewritten by hooks/refresh-terms.js; edit above this line) ---';
const HEADER = [
  '# Private terms: the pre-commit check (hooks/check-private.js) blocks a commit that adds any of these.',
  '# Case is ignored and only whole words match. This file is gitignored.',
  '# Add your own terms on separate lines above the tracker block. A line starting with ! is never flagged',
  '# (for a false alarm, e.g. "!acme").',
  '',
];

// Parts of a job link that belong to the job site or are generic, not the company.
const GENERIC = /^(www\d*|jobs?|careers?|career|boards?|job-boards|apply|recruit(ing)?|ats|staff|americas|us|usa|en|en-us|com|net|org|io|co|hr|edu|ai|portal|external|corporate|search|jobdetails|candidateportal|wd\d+|myworkdayjobs|icims|applytojob|bamboohr|breezy|isolvedhire|paycomonline|paylocity|ultipro|hirebridge|appone|recruitingbypaycor|linkedin|adp|workforcenow|greenhouse|lever|ashbyhq|smartrecruiters|rippling|dayforcehcm|oneclick-ui|google|docs|forms|workable|silkroad|company|publication|view|v\d+)$/i;
// Job sites whose first path part is the company's board name.
const PATH_BOARD = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|rippling\.com|dayforcehcm\.com)$/i;

function nameVariants(name) {
  const out = new Set();
  const add = (s) => { s = String(s || '').trim(); if (s.length >= 3) out.add(s); };
  name = String(name || '').trim();
  add(name);
  const paren = name.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  const base = paren ? paren[1] : name;
  if (paren) { add(base); add(paren[2]); }
  const noLegal = base.replace(/,?\s+(LLC|L\.L\.C\.|Inc\.?|Corp\.?|Co\.?|Ltd\.?|P\.A\.|P\.C\.|PLLC)$/i, '');
  add(noLegal);
  add(noLegal.replace(/^The\s+/i, ''));
  return [...out];
}

function linkTokens(link) {
  let u;
  try { u = new URL(String(link || '').trim()); } catch (e) { return []; }
  const out = new Set();
  const add = (s) => {
    s = String(s || '').toLowerCase().replace(/^(staff|americas|careers)-/, '').replace(/\.com$/, '');
    if (s.length >= 4 && !GENERIC.test(s) && !/^\d+$/.test(s) && !/^[a-z]{2}-[a-z]{2}$/.test(s)) out.add(s);
  };
  const host = u.hostname.toLowerCase();
  if (/linkedin\.com$/.test(host)) return [];  // the job's own title and ID, already covered by the name
  host.split('.').forEach(add);
  const segs = u.pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  if (PATH_BOARD.test(host)) {
    const seg = segs.find((s) => !GENERIC.test(s) && !/^[a-z]{2}-[A-Z]{2}$/.test(s));
    if (seg) add(seg);
  }
  // Workday: the site name after the locale ("QuorvantCareers", "Halden"), unless it's a generic one.
  if (/myworkdayjobs\.com$/.test(host)) {
    const site = segs[0] && /^[a-z]{2}-[A-Z]{2}$/.test(segs[0]) ? segs[1] : segs[0];
    if (site && !/careers?|external|recruit/i.test(site)) add(site);
  }
  return [...out];
}

// A job title is added when it's long enough to be specific ("Senior Billing Integrations Analyst"), with and
// without a trailing "(Remote)"-style note. Short, common ones ("Software Engineer II") would only cause false
// alarms and say little on their own.
const ROLE_MIN = 25;
function roleTerms(role) {
  role = String(role || '').replace(/\s+/g, ' ').trim();
  const out = new Set();
  [role, role.replace(/\s*\([^)]*\)\s*$/, '')].forEach((r) => { if (r.length >= ROLE_MIN) out.add(r); });
  return [...out];
}

function main() {
  const rows = JSON.parse(fs.readFileSync(0, 'utf8') || '[]');
  const terms = new Map();  // lowercase -> as written (matching ignores case, so one of each is enough)
  const add = (t) => { if (!terms.has(t.toLowerCase())) terms.set(t.toLowerCase(), t); };
  rows.forEach((r) => { nameVariants(r[0]).forEach(add); linkTokens(r[1]).forEach(add); roleTerms(r[2]).forEach(add); });
  const old = fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n') : HEADER.join('\n') + '\n';
  const mine = old.includes(MARK) ? old.slice(0, old.indexOf(MARK)) : old;
  const sorted = [...terms.values()].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  fs.writeFileSync(FILE, mine.replace(/\n*$/, '\n\n') + MARK + '\n' + sorted.join('\n') + '\n');
  console.log(`private-terms.txt: ${sorted.length} terms from ${rows.length} tracker rows`);
}

if (require.main === module) main();
module.exports = { nameVariants, linkTokens, roleTerms };
