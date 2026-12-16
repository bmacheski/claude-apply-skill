// A proposed split: the code still decides whether an email is about an application and what its status is, but
// Claude names the company and role of every new row. It's measured here before any extraction code is removed.
//
//   1. The code reads the email as it does today. No row means it was ignored: Claude is never asked.
//   2. For a new row, Claude reads the trimmed, redacted email through the script's own askClaude(). Its company and
//      role replace the code's when they pass the same checks a review answer gets: plain text, found in the email,
//      not a job site. Otherwise the code's values stay.
//   3. If the code saved the email for review, that same answer goes through applyReviewAnswers(), as today.
//
// One Claude call per new row. See claude-client.js for ANTHROPIC_API_KEY and CLAUDE_MODEL.
//
//   npm run eval:extract-claude
const { sync, message } = require('../../test/harness');
const { reviewAnswer, MODEL } = require('./claude-client');

module.exports = {
  name: `code decides, Claude names company and role (${MODEL}, trimmed and redacted)`,
  async parse(email) {
    const { sheet, gs } = sync([], [email]);
    if (sheet.getLastRow() < 2) return { company: '', role: '', status: '', flagged: false };
    const col = (h) => gs.COL[h];
    const textCell = sheet.getRange(2, col('Review Text'));
    const saved = String(textCell.getValue() || '');
    const entry = saved && saved.indexOf(gs.UNCLEAR) !== 0 ? saved : gs.trimEmail(message(email));

    const raw = reviewAnswer(entry);
    const a = (JSON.parse(raw) || [])[0] || {};
    const hay = gs.normalize(entry);
    const grounded = (v) => v && gs.normalize(v).length >= 2 && gs.containsWord(hay, gs.normalize(v));
    const company = gs.answerText(a.company), role = gs.answerText(a.role);
    if (company && grounded(company) && gs.normalize(company).length >= 3 && !gs.nonEmployerCompany(company)) {
      sheet.getRange(2, col('Company')).setValue(company);
      gs.invalidateCompanyCache();
    }
    if (role && grounded(role)) sheet.getRange(2, col('Role')).setValue(role);

    if (saved && saved.indexOf(gs.UNCLEAR) !== 0) {
      sheet.getRange(2, col('Review Answer')).setValue(raw);
      gs.applyReviewAnswers(sheet);
    }
    const row = sheet.rows()[0] || {};
    return { company: String(row.Company || ''), role: String(row.Role || ''), status: String(row.Status || ''),
      flagged: String(row['Review Text'] || '') !== '' };
  },
};
