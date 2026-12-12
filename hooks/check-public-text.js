#!/usr/bin/env node
// Claude Code PreToolUse hook (Bash and PowerShell): the commit hooks never see text that goes to GitHub
// another way, so this checks it before the command runs:
//  - gh pr / issue / release / gist / api commands: their titles, bodies and comments (the command text,
//    plus any --body-file / -F file it names);
//  - git push: the command and the branch being pushed.
// Only commands aimed at this repo are checked: run from inside it, naming its folder, or naming
// bmacheski/claude-apply-skill. A hit blocks the command (exit 2) and tells Claude what to reword.
// PRIVATE_OK="Term" in front of the command lets that one term through, as in check-private.js; only use it
// once the user has said so for that term.
// Set up in ~/.claude/settings.json (see README.md, "Keeping private details out of the repo").
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadTerms, findPrivate, okTerms } = require('./check-private');

const ROOT = path.resolve(__dirname, '..');
const slash = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();
const PUBLIC = /\bgh\s+(pr|issue|release|gist|api)\b|\bgit\s+push\b/;

// The command without here-doc bodies and quoted strings, so text that only mentions "gh pr" or
// "git push" (a commit message, a sed pattern) doesn't count as running it.
function runs(command) {
  return command
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(\n|$)/g, ' ')
    .replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, ' ');
}

// Whether this command sends text to GitHub for this repo.
function aimedHere(command, cwd) {
  if (!PUBLIC.test(runs(command))) return false;
  const folder = /\.claude\/skills\/apply(?![\w.-])/;  // not apply-other
  return folder.test(slash(cwd)) || folder.test(slash(command)) || /\bclaude-apply-skill\b/i.test(command);
}

// The texts to check: the command, files it passes as a body, and the branch a push sends.
function textsOf(command) {
  const texts = [['command', command]];
  for (const m of command.matchAll(/(?:--body-file|-F|--input)[ =]("[^"]+"|'[^']+'|\S+)/g)) {
    const f = m[1].replace(/^["']|["']$/g, '');
    if (f === '-') continue;
    try { texts.push([f, fs.readFileSync(path.isAbsolute(f) ? f : path.join(ROOT, f), 'utf8')]); } catch (e) { /* not a file */ }
  }
  if (/\bgit\s+push\b/.test(command)) {
    try { texts.push(['branch', execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()]); } catch (e) { /* no git */ }
  }
  return texts;
}

function check(input) {
  const command = String((input.tool_input || {}).command || '');
  if (!aimedHere(command, input.cwd)) return [];
  const ok = okTerms((command.match(/\bPRIVATE_OK=("[^"]*"|'[^']*'|\S+)/) || [])[1]?.replace(/^["']|["']$/g, ''));
  const terms = loadTerms(ROOT, ok);
  const problems = [];
  for (const [where, text] of textsOf(command)) {
    text.split(/\r?\n/).forEach((line, i) => findPrivate(line, terms).forEach((hit) => problems.push(`${where} line ${i + 1}: ${hit}`)));
  }
  return problems;
}

if (require.main === module) {
  let raw = '';
  process.stdin.on('data', (d) => { raw += d; });
  process.stdin.on('end', () => {
    let problems;
    try { problems = check(JSON.parse(raw)); } catch (e) { process.exit(0); }  // never block on a bad payload
    if (!problems.length) process.exit(0);
    console.error('Stopped: this command would send private information to GitHub (claude-apply-skill is public).');
    problems.slice(0, 30).forEach((p) => console.error('  ' + p));
    console.error('Reword it with made-up names or general wording. Do not add "!term" or PRIVATE_OK without the user\'s OK.');
    process.exit(2);
  });
}

module.exports = { aimedHere, textsOf, check };
