#!/usr/bin/env node
// Runs the fixed checks on the Activity tab's values.
//   node audit/run.js activity.json [--all] [--applications applications.json] [--me "First Last"]
// activity.json holds the tab's values as the Sheets connector returns them: a JSON array of rows, header first
// (or an object with a "values" array). Prints { flags, corrected, unflagged, stats } as JSON.
// --all checks every line, not only lines with an empty Check column.
// --applications: the Applications tab's values, so a new row can be compared with the jobs already there.
// --me: the applicant's name (repeatable), so an email they sent isn't taken for an employer's.
const fs = require('fs');
const { audit } = require('./checks');

const file = process.argv[2];
if (!file) { console.error('usage: node audit/run.js activity.json [--all]'); process.exit(2); }
const read = (f) => { const d = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(d) ? d : d.values; };
const opt = (name) => process.argv.flatMap((a, i) => (a === name ? [process.argv[i + 1]] : []));
const values = read(file);
if (!Array.isArray(values) || !values.length || !Array.isArray(values[0])) {
  console.error('expected the Activity values: an array of rows, header first'); process.exit(2);
}
const apps = opt('--applications')[0];
console.log(JSON.stringify(audit(values, {
  onlyUnchecked: !process.argv.includes('--all'),
  applications: apps ? read(apps) : null,
  me: opt('--me'),
}), null, 2));
