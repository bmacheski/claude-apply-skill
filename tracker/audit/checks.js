// The Activity audit's rules live in Code.gs (Audit), so the hourly sync runs them in Google.
// This loads Code.gs in Node with empty stand-ins for the Apps Script services and exposes the same functions,
// for audit/run.js and the tests.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = {
  PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {}, deleteProperty() {} }) },
  Logger: { log() {} },
  Session: { getScriptTimeZone: () => 'America/New_York' },
  Utilities: { formatDate: (d) => d.toLocaleString('en-US'), sleep() {} },
  SpreadsheetApp: { WrapStrategy: {} },
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8'), ctx, { filename: 'Code.gs' });

// Results are copied out as plain data: arrays made inside the vm context aren't this context's Array.
const plain = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
module.exports = Object.fromEntries(Object.entries(ctx.Audit).map(([name, fn]) => [name, (...args) => plain(fn(...args))]));
