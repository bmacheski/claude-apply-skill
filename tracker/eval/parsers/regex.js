// The parser being measured: the tracker script's own handleMessage(), run against an empty sheet.
// A parser takes one email and returns what it would record:
//   { company, role, status, flagged }   flagged = it saved the email for review (the LLM task or you)
// Any other parser (an LLM, say) can be compared on the same emails by exporting the same shape.
const { sync } = require('../../test/harness');

module.exports = {
  name: 'regex (tracker script)',
  async parse(email) {
    const { sheet } = sync([], [email]);
    const row = sheet.rows()[0] || {};
    return {
      company: String(row.Company || ''),
      role: String(row.Role || ''),
      status: String(row.Status || ''),
      flagged: String(row['Review Text'] || '') !== '',
    };
  },
};
