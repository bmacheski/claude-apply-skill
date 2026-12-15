// The privacy checks: which terms count, the one-time PRIVATE_OK override, and which commands the
// Claude Code hook looks at. Uses a made-up profile and term list in a temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadTerms, findPrivate, okTerms } = require('../check-private');
const { aimedHere, textsOf } = require('../check-public-text');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-'));
fs.writeFileSync(path.join(dir, 'profile.md'), '- Name: Robin Quayle\n- Email: robin.q@example.com\n- Phone: (555) 010-2233\n');
fs.writeFileSync(path.join(dir, 'private-terms.txt'), '# companies\nHarborline\nFenwick Analytics\nQuillmark\n!Quillmark\n');

test('profile details and tracker companies are found; allowed terms are not', () => {
  const terms = loadTerms(dir, okTerms(''));
  assert.deepEqual(findPrivate('Applied to Harborline today', terms), ['a private term "Harborline"']);
  assert.ok(findPrivate('call 555-010-2233', terms).some((h) => /phone/.test(h)));
  assert.ok(findPrivate('from robin.q@example.com', terms).length > 0);
  assert.deepEqual(findPrivate('Quillmark is allowed', terms), []);
  assert.deepEqual(findPrivate('Harborlines and fenwickanalytics', terms), []);  // whole names only
});

test('a branch name with a private term is caught, as the pre-push hook splits it', () => {
  const terms = loadTerms(dir, okTerms(''));
  const words = (branch) => branch.replace(/[\/_-]/g, ' ');
  assert.ok(findPrivate(words('audit-fix-ignore-robin-mail'), terms).length > 0);
  assert.ok(findPrivate(words('audit-fix-harborline_dates'), terms).length > 0);
  assert.deepEqual(findPrivate(words('audit-fix-ignore-own-mail'), terms), []);
});

test('PRIVATE_OK lets only the named term through', () => {
  const terms = loadTerms(dir, okTerms('harborline'));
  assert.deepEqual(findPrivate('Harborline', terms), []);
  assert.deepEqual(findPrivate('Fenwick Analytics', terms), ['a private term "Fenwick Analytics"']);
  assert.equal(okTerms(' A , b ').size, 2);
});

test('the hook only looks at GitHub-bound commands aimed at this repo', () => {
  const here = 'C:\\Users\\someone\\.claude\\skills\\apply';
  assert.equal(aimedHere('gh pr create --title x', here), true);
  assert.equal(aimedHere('cd /c/Users/someone/.claude/skills/apply && git push -u origin x', '/tmp'), true);
  assert.equal(aimedHere('gh pr comment 3 --repo bmacheski/claude-apply-skill -b hi', '/tmp'), true);
  assert.equal(aimedHere('git status', here), false);
  assert.equal(aimedHere('gh pr create --title x', 'C:\\work\\other-app'), false);
  assert.equal(aimedHere('cd ~/.claude/skills/apply-other && gh pr list', '/tmp'), false);
  // Only mentioned, not run: inside a commit message here-doc or a quoted argument.
  assert.equal(aimedHere("git commit -F - <<'EOF'\nchecks gh pr/issue and git push\nEOF", here), false);
  assert.equal(aimedHere('grep -n "gh pr create" README.md', here), false);
  // Run, with the text in quotes or a here-doc body: still checked.
  assert.equal(aimedHere('gh pr create --title "Fix" --body-file - <<\'EOF\'\nbody\nEOF', here), true);
});

test('a --body-file is read and checked along with the command', () => {
  const body = path.join(dir, 'body.md');
  fs.writeFileSync(body, 'Fixes the Fenwick Analytics row');
  const texts = textsOf(`gh pr create --title t --body-file "${body}"`);
  assert.equal(texts.length, 2);
  assert.match(texts[1][1], /Fenwick Analytics/);
  assert.equal(textsOf('gh pr create --body-file - <<EOF').length, 1);
});
