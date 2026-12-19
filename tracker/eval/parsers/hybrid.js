// The production pipeline with a local model in place of Claude's review: the tracker script's regex handles the
// email first; anything it saves for review goes to Ollama, and the answer goes through applyReview().
//
//   npm run eval -- --parser=eval/parsers/hybrid.js
//
// HYBRID_INPUT=full   the model gets the whole email instead of the trimmed, redacted Review Text. Tests whether
//                     trimming or redaction removes what the reviewer needs (only sensible with a local model).
// See ollama-client.js for OLLAMA_URL and OLLAMA_MODEL.
const { sync } = require('../../test/harness');
const { reviewAnswer, MODEL } = require('./ollama-client');

const FULL = process.env.HYBRID_INPUT === 'full';

module.exports = {
  name: `regex + ollama review (${MODEL}, ${FULL ? 'whole email' : 'trimmed and redacted'})`,
  async parse(email) {
    const { sheet, gs } = sync([], [email]);
    const textCol = gs.COL['Review Text'];
    // No row: the regex ignored the email, so there's nothing to review.
    const text = sheet.getLastRow() >= 2 ? String(sheet.getRange(2, textCol).getValue() || '') : '';

    // Saved for review, and not already marked UNCLEAR for you (those skip Claude's review in production too).
    if (text && text.indexOf(gs.UNCLEAR) !== 0) {
      let entry = text;
      if (FULL) {
        entry = `Subject: ${email.subject}\nFrom: ${email.from}\nDate: ${text.match(/^Date: (.*)$/m)?.[1] || ''}\n${email.body}`;
        sheet.getRange(2, textCol).setValue(entry);
      }
      gs.applyReview(sheet, 2, await reviewAnswer(entry));
    }

    const row = sheet.rows()[0] || {};
    return {
      company: String(row.Company || ''),
      role: String(row.Role || ''),
      status: String(row.Status || ''),
      flagged: String(row['Review Text'] || '') !== '',
    };
  },
};
