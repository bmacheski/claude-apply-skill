// Claude first: every email, trimmed and redacted the way the script saves it for review, goes to Claude through
// the script's own askClaude(), and the answer goes through applyReviewAnswers() (allowed statuses, company and role
// must appear in the email, plain text only). If Claude's answer doesn't settle the email, the regex reads it
// instead, so an API outage or an unclear answer still gets the script's own reading.
//
//   npm run eval -- --parser=eval/parsers/claude.js
//   npm run eval -- --parser=eval/parsers/claude.js --no-fallback   Claude only, no regex fallback
//
// See claude-client.js for ANTHROPIC_API_KEY and CLAUDE_MODEL.
const { loadScript, FakeSheet, message, sync } = require('../../test/harness');
const { reviewAnswer, MODEL } = require('./claude-client');

const FALLBACK = !process.argv.includes('--no-fallback');
let fellBack = 0;
process.on('exit', () => { if (FALLBACK) console.error(`Fell back to the regex: ${fellBack} email(s)`); });

const rowOf = (sheet) => {
  const row = sheet.rows()[0] || {};
  return { company: String(row.Company || ''), role: String(row.Role || ''), status: String(row.Status || ''),
    flagged: String(row['Review Text'] || '') !== '' };
};

module.exports = {
  name: `claude first (${MODEL}, trimmed and redacted)${FALLBACK ? ', regex fallback' : ''}`,
  async parse(email) {
    const gs = loadScript();
    const entry = gs.trimEmail(message(email));
    // One row holding the email for review, as the script creates it: status "Needs review", nothing else known.
    const sheet = new FakeSheet([[]]);
    gs.loadColumns(sheet);
    sheet.getRange(2, gs.COL['Status']).setValue('Needs review');
    sheet.getRange(2, gs.COL['Review Text']).setValue(entry);
    sheet.getRange(2, gs.COL['Review Answer']).setValue(reviewAnswer(entry));
    gs.applyReviewAnswers(sheet);
    const got = rowOf(sheet);
    if (!got.flagged || !FALLBACK) return got;
    fellBack++;
    return rowOf(sync([], [email]).sheet);
  },
};
