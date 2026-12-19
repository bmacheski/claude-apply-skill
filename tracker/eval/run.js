// Measures a parser against labeled emails (eval/emails.json): how often it gets the company, role and
// status right, how often it hands an email off for review, and how often it is wrong without saying so.
//
//   npm run eval                          the regex parser (the tracker script)
//   npm run eval -- --verbose             every case, not just the misses
//   npm run eval -- --parser=eval/parsers/<file>.js
//   npm run eval -- --json                machine-readable results
//
// Outcomes per email:
//   correct  every expected field is right
//   flagged  something is missing or wrong, but the email was saved for review, so it gets fixed
//   wrong    something is wrong and nothing flagged it: the sheet now says something false. The number to keep at 0.
const fs = require('fs');
const path = require('path');

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v === undefined ? true : v];
}));
const parser = require(path.resolve(args.parser || path.join(__dirname, 'parsers', 'regex.js')));
const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, 'emails.json'), 'utf8'));

// The same legal words the tracker script's normalize() ignores, so "Acme Corp" and "Acme Corporation" match.
const LEGAL = /\b(inc|llc|l l c|corp|corporation|company|co|ltd|pllc|p a|p c)\b/g;
const company = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9& ]+/g, ' ').replace(LEGAL, ' ').replace(/\s+/g, ' ').trim();
const role = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').replace(/[\s.,!:;-]+$/, '').trim();

// One field: 'right', 'blank' (left empty when a value was expected) or 'wrong'.
function judge(expected, got, norm) {
  if (norm(expected) === norm(got)) return 'right';
  return norm(got) === '' ? 'blank' : 'wrong';
}

function score(c, got) {
  const e = c.expect;
  // Should be ignored: right only if the parser recorded nothing at all.
  if (e.ignore) {
    const none = !got.company && !got.status;
    const f = none ? 'right' : 'wrong';
    return { id: c.id, outcome: none ? 'correct' : got.flagged ? 'flagged' : 'wrong',
      fields: { company: f, role: f, status: f }, got, expect: { company: '(ignored)', role: '(ignored)', status: '(ignored)' } };
  }
  const fields = {
    // The email doesn't name a company: any guess is unsupported, so only a flag is right.
    company: e.company === null ? (got.flagged ? 'right' : 'wrong') : judge(e.company, got.company, company),
    role: judge(e.role, got.role, role),
    // Not about an application: the right answer is to leave it for review.
    status: e.status === null
      ? (got.flagged ? 'right' : 'wrong')
      : got.status === 'Needs review' ? 'blank' : judge(e.status, got.status, (s) => String(s)),
  };
  const allRight = Object.values(fields).every((f) => f === 'right');
  const outcome = allRight ? 'correct' : got.flagged ? 'flagged' : 'wrong';
  return { id: c.id, outcome, fields, got, expect: e };
}

(async () => {
  const results = [];
  for (const c of cases) results.push(score(c, await parser.parse({ from: c.from, subject: c.subject, body: c.body })));

  const n = results.length;
  const count = (k) => results.filter((r) => r.outcome === k).length;
  const pct = (x) => `${Math.round((100 * x) / n)}%`.padStart(4);
  const fieldStats = ['company', 'role', 'status'].map((f) => {
    const t = { right: 0, blank: 0, wrong: 0 };
    results.forEach((r) => t[r.fields[f]]++);
    return [f, t];
  });

  if (args.json) {
    console.log(JSON.stringify({ parser: parser.name, cases: n, correct: count('correct'), flagged: count('flagged'),
      wrong: count('wrong'), fields: Object.fromEntries(fieldStats), results }, null, 2));
    return;
  }

  console.log(`Parser: ${parser.name}   emails: ${n}\n`);
  console.log(`  correct  ${String(count('correct')).padStart(3)}  ${pct(count('correct'))}   right with no help`);
  console.log(`  flagged  ${String(count('flagged')).padStart(3)}  ${pct(count('flagged'))}   saved for review (the LLM task finishes these)`);
  console.log(`  wrong    ${String(count('wrong')).padStart(3)}  ${pct(count('wrong'))}   wrong and NOT flagged: the sheet is now false\n`);
  console.log('  field     right  blank  wrong');
  for (const [f, t] of fieldStats) {
    console.log(`  ${f.padEnd(8)} ${String(t.right).padStart(6)} ${String(t.blank).padStart(6)} ${String(t.wrong).padStart(6)}`);
  }

  const show = results.filter((r) => args.verbose || r.outcome !== 'correct');
  const order = { wrong: 0, flagged: 1, correct: 2 };
  show.sort((a, b) => order[a.outcome] - order[b.outcome]);
  if (show.length) console.log('');
  for (const r of show) {
    console.log(`${r.outcome.toUpperCase().padEnd(8)} ${r.id}`);
    for (const f of ['company', 'role', 'status']) {
      if (r.fields[f] === 'right' && !args.verbose) continue;
      const want = r.expect[f] === null ? '(should be flagged)' : JSON.stringify(r.expect[f]);
      console.log(`         ${f.padEnd(8)} ${r.fields[f].padEnd(6)} got ${JSON.stringify(r.got[f])}  want ${want}`);
    }
  }
})();
