// A local model reads every email, whole: no regex, no trimming, no redaction (nothing leaves the machine).
// Its answer goes through Code.gs's applyReviewAnswers(), the same checks a review answer gets in production
// (allowed statuses, company and role must appear in the email, plain text only).
//
//   npm run eval -- --parser=eval/parsers/ollama.js
//
// See ollama-client.js for OLLAMA_URL and OLLAMA_MODEL.
const { loadScript, FakeSheet, message } = require('../../test/harness');
const { reviewAnswer, MODEL } = require('./ollama-client');

module.exports = {
  name: `ollama only (${MODEL}, whole email)`,
  async parse(email) {
    const gs = loadScript();
    const m = message(email);
    const entry = `Subject: ${email.subject}\nFrom: ${email.from}\nDate: ${gs.stamp(m.getDate())}\n${email.body}`;

    // One row holding the email for review, as the script creates it: status "Needs review", nothing else known.
    // (A blank status would count as typed by hand, which the rules never overwrite.)
    const sheet = new FakeSheet([[]]);
    gs.loadColumns(sheet);
    const col = (h) => gs.COL[h];
    sheet.getRange(2, col('Status')).setValue('Needs review');
    sheet.getRange(2, col('Review Text')).setValue(entry);
    sheet.getRange(2, col('Review Answer')).setValue(await reviewAnswer(entry));
    gs.applyReviewAnswers(sheet);

    const row = sheet.rows()[0] || {};
    return {
      company: String(row.Company || ''),
      role: String(row.Role || ''),
      status: String(row.Status || ''),
      flagged: String(row['Review Text'] || '') !== '',
    };
  },
};
