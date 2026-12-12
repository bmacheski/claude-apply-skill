#!/usr/bin/env node
// Pre-commit check: stops a commit whose staged changes contain something private.
//  - your name, email, phone, street and profile links, read from profile.md (gitignored)
//  - every term in private-terms.txt (gitignored): companies you've applied to and the names their job links
//    use (kept current by hooks/refresh-terms.js), the sheet and script IDs, anything you add yourself
//  - the private files themselves: profile.md, private-terms.txt, tracker/.clasp.json
// Only added lines are checked, so removing a private term is never blocked.
// A false alarm: add "!term" to private-terms.txt. To let one term through for one commit only, after
// reading the flagged lines yourself: PRIVATE_OK="Term" git commit ... (comma-separate several). Everything
// else stays checked, so --no-verify is never needed.
// hooks/check-public-text.js reuses loadTerms() and findPrivate() for PR text and pushes.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let root = ROOT;
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 << 20 });
const read = (f) => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { return ''; } };
const norm = (s) => s.replace(/[‘’‛ʼ`´]/g, "'").replace(/[“”‟]/g, '"');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const PRIVATE_FILES = ['profile.md', 'private-terms.txt', 'tracker/.clasp.json'];

// Terms named in PRIVATE_OK (comma-separated), let through for this one run.
function okTerms(value) {
  return new Set(String(value || '').split(',').map((t) => norm(t.trim()).toLowerCase()).filter(Boolean));
}

// dir: the repo root holding profile.md and private-terms.txt (default: this repo). ok: terms let through this once.
function loadTerms(dir, ok = okTerms(process.env.PRIVATE_OK)) {
  if (dir) root = dir;
  const terms = [];  // { label, re } or { label, digits }
  const word = (label, text) => {
    text = norm(text.trim());
    if (text.length >= 3) terms.push({ label, text, re: new RegExp('(^|[^A-Za-z0-9])' + esc(text) + '(?![A-Za-z0-9])', 'i') });
  };
  const FIELD = /^\s*[-*]\s*(Name|First name|Last name|Email|Phone|Street|LinkedIn|GitHub|Website|Portfolio)\s*:\s*(.+?)\s*$/gim;
  for (const m of read('profile.md').matchAll(FIELD)) {
    const field = m[1].toLowerCase(), value = m[2].replace(/^`|`$/g, '');
    if (field === 'phone') {
      const d = value.replace(/\D/g, '').slice(-10);
      if (d.length === 10) terms.push({ label: 'your phone number', text: '(phone)', digits: d });
    } else if (/linkedin|github|website|portfolio/.test(field)) {
      word('your ' + m[1], value.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, ''));
    } else if (field === 'email') {
      word('your email', value);
      word('your email', value.split('@')[0]);
    } else if (/name/.test(field)) {
      value.split(/\s+/).forEach((w) => word('your name', w));
    } else {
      word('your ' + field, value);
    }
  }
  const allowed = new Set();
  read('private-terms.txt').split(/\r?\n/).forEach((line) => {
    const t = line.trim();
    if (!t || t.startsWith('#')) return;
    if (t.startsWith('!')) allowed.add(norm(t.slice(1).trim()).toLowerCase());
    else word('a private term', t);
  });
  const skipped = terms.filter((t) => ok.has(t.text.toLowerCase()));
  if (skipped.length) console.error(`PRIVATE_OK: letting ${[...new Set(skipped.map((t) => `"${t.text}"`))].join(', ')} through this once; everything else is checked.`);
  return terms.filter((t) => !allowed.has(t.text.toLowerCase()) && !ok.has(t.text.toLowerCase()));
}

// Each private term in one line of text, as "label \"term\"".
function findPrivate(text, terms) {
  const line = norm(text), digits = text.replace(/\D/g, '');
  return terms.filter((t) => (t.digits ? digits.includes(t.digits) : t.re.test(line))).map((t) => `${t.label} "${t.text}"`);
}

// With a file argument (hooks/commit-msg passes the message file), checks the commit message instead.
function checkMessage(file) {
  const terms = loadTerms();
  const problems = [];
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((text, i) => {
    if (text.startsWith('#')) return;
    findPrivate(text, terms).forEach((hit) => problems.push(`commit message line ${i + 1}: ${hit}`));
  });
  if (problems.length) {
    console.error('\nCommit stopped: private information in the commit message.\n');
    problems.forEach((p) => console.error('  ' + p));
    console.error('\nReword the message. A false alarm: add "!term" to private-terms.txt (ask the user first).\n');
    process.exit(1);
  }
}

function main() {
  root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  if (process.argv[2]) return checkMessage(process.argv[2]);
  const problems = [];
  const staged = git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z').split('\0').filter(Boolean);
  staged.filter((f) => PRIVATE_FILES.includes(f)).forEach((f) => problems.push(`${f}: private file, never commit it (git rm --cached ${f})`));

  const terms = loadTerms();
  if (!read('profile.md')) problems.push('profile.md not found: the check can\'t tell what your personal details are');
  const check = (where, text) => findPrivate(text, terms).forEach((hit) => problems.push(`${where}: ${hit}`));
  staged.forEach((f) => check(`${f} (file name)`, f));

  const diff = git('diff', '--cached', '-U0', '--no-color', '--no-ext-diff', '--diff-filter=ACMR');
  let file = '', n = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) { file = l.replace(/^\+\+\+ (b\/)?/, ''); continue; }
    const hunk = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (hunk) { n = Number(hunk[1]); continue; }
    if (l.startsWith('+') && file && !PRIVATE_FILES.includes(file)) { check(`${file}:${n}`, l.slice(1)); n++; }
  }

  if (problems.length) {
    console.error('\nCommit stopped: private information in the staged changes.\n');
    problems.slice(0, 50).forEach((p) => console.error('  ' + p));
    if (problems.length > 50) console.error(`  ... and ${problems.length - 50} more`);
    console.error('\nUse made-up names instead. A false alarm: add "!term" to private-terms.txt (ask the user first).\n');
    process.exit(1);
  }
}

if (require.main === module) main();
module.exports = { loadTerms, findPrivate, okTerms, norm };
