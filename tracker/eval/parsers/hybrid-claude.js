// What the script does today with ANTHROPIC_API_KEY set: the regex reads the email first, and anything it saves for
// review goes to Claude through the script's own askClaude(), then through applyReviewAnswers().
//
//   npm run eval -- --parser=eval/parsers/hybrid-claude.js
//
// See claude-client.js for ANTHROPIC_API_KEY and CLAUDE_MODEL.
const { sync } = require('../../test/harness');
const { reviewAnswer, MODEL } = require('./claude-client');

module.exports = {
  name: `regex + claude review (${MODEL}, trimmed and redacted)`,
  async parse(email) {
    const { sheet, gs } = sync([], [email]);
    const textCol = gs.COL['Review Text'];
    const text = sheet.getLastRow() >= 2 ? String(sheet.getRange(2, textCol).getValue() || '') : '';
    // Saved for review and not already marked UNCLEAR for you (those skip review in production too).
    if (text && text.indexOf(gs.UNCLEAR) !== 0) {
      sheet.getRange(2, gs.COL['Review Answer']).setValue(reviewAnswer(text));
      gs.applyReviewAnswers(sheet);
    }
    const row = sheet.rows()[0] || {};
    return { company: String(row.Company || ''), role: String(row.Role || ''), status: String(row.Status || ''),
      flagged: String(row['Review Text'] || '') !== '' };
  },
};
