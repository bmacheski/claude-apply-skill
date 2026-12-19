// Runs the tracker script (the .gs files) in Node with small stand-ins for the Apps Script services it uses,
// so handleMessage() and the parsing helpers can be tested without Google.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The script files in the order Apps Script loads them (filePushOrder in .clasp.example.json). Each runs as its own
// script in one shared global, as in Apps Script, so a file that uses another file's top-level value before it
// has loaded fails here too. Every .gs file must be listed.
const ROOT = path.join(__dirname, "..");
const FILES = JSON.parse(fs.readFileSync(path.join(ROOT, ".clasp.example.json"), "utf8")).filePushOrder;
const onDisk = fs.readdirSync(ROOT).filter((f) => f.endsWith(".gs")).sort();
if (JSON.stringify([...FILES].sort()) !== JSON.stringify(onDisk)) {
  throw new Error("filePushOrder in .clasp.example.json must list every .gs file: " + onDisk.join(", "));
}
const SOURCES = FILES.map((f) => [f, fs.readFileSync(path.join(ROOT, f), "utf8")]);

const HEADERS = ['Date Applied', 'Company', 'Role', 'Status', 'Posting Link', 'Location', 'Expected Salary', 'Posted Salary', 'Last Update', 'Last Change', 'Review Text', 'Posting Check'];

// A fresh copy of the script each time, so no state leaks between tests.
// `props` are script properties (e.g. { MY_INFO: 'Sam, Rivera' }).
function loadScript(props = {}) {
  const ctx = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: (k) => { delete props[k]; },
      }),
    },
    Logger: { log() {} },
    Session: { getScriptTimeZone: () => 'America/New_York' },
    // A script lock that is free unless a test takes it (lockState.held = true).
    lockState: { held: false, released: 0 },
    LockService: {
      getScriptLock() {
        const s = ctx.lockState;
        return {
          tryLock: () => { if (s.held) return false; s.held = true; return true; },
          releaseLock: () => { s.held = false; s.released++; },
        };
      },
    },
    Utilities: {
      formatDate: (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`,
      sleep() {},
    },
    SpreadsheetApp: { WrapStrategy: { CLIP: 'CLIP', WRAP: 'WRAP', OVERFLOW: 'OVERFLOW' } },
  };
  vm.createContext(ctx);
  for (const [filename, code] of SOURCES) vm.runInContext(code, ctx, { filename });
  return ctx;
}

// The spreadsheet that holds the tabs: the Applications tab plus any the script creates (Activity).
class FakeSpreadsheet {
  constructor() { this.tabs = {}; }
  getSheetByName(n) { return this.tabs[n] || null; }
  insertSheet(n) { this.tabs[n] = new FakeSheet([], { name: n, headers: null, parent: this }); return this.tabs[n]; }
}

// Just enough of a Sheet: values, notes and number formats, 1-based like Apps Script.
// The Applications tab by default; `headers: null` gives an empty tab whose rows can be any width.
class FakeSheet {
  constructor(rows = [], { name = 'Applications', headers = HEADERS, parent } = {}) {
    this.name = name;
    this.width = headers ? headers.length : 0;
    this.parent = parent || new FakeSpreadsheet();
    this.parent.tabs[name] = this;
    this.data = headers ? [headers.slice(), ...rows.map((r) => this.pad(r))] : [];
    this.notes = this.data.map((r) => r.map(() => ''));
    this.formats = this.data.map((r) => r.map(() => ''));
  }
  getName() { return this.name; }
  hideSheet() { this.hidden = true; return this; }
  isSheetHidden() { return !!this.hidden; }
  getParent() { return this.parent; }
  pad(r) {
    this.width = Math.max(this.width, r.length);
    return Array.from({ length: this.width }, (_, i) => (r[i] === undefined ? '' : r[i]));
  }
  // Grows the grid so (r, c), 0-based, exists: writing past the edge works as in Sheets.
  ensure(r, c) {
    this.width = Math.max(this.width, c + 1);
    while (this.data.length <= r) {
      this.data.push([]); this.notes.push([]); this.formats.push([]);
    }
    for (const grid of [this.data, this.notes, this.formats]) {
      for (const row of grid) while (row.length < this.width) row.push('');
    }
  }
  clear() { this.data = []; this.notes = []; this.formats = []; this.width = 0; return this; }
  getLastRow() { return this.data.length; }
  getLastColumn() { return this.width; }
  // As in Sheets, appendRow writes after the last row with a value: a row whose values were cleared
  // (the Delete key) is reused, and any notes left on it stay put.
  appendRow(r) {
    const filled = (row) => row.some((v) => v !== '' && v !== null && v !== undefined);
    let at = this.data.length;
    while (at > 1 && !filled(this.data[at - 1])) at--;
    if (at < this.data.length) {
      this.data[at] = this.pad(r);
      this.ensure(at, this.width - 1);
      return;
    }
    this.data.push(this.pad(r));
    this.notes.push(this.data[0].map(() => ''));
    this.formats.push(this.data[0].map(() => ''));
    this.ensure(this.data.length - 1, this.width - 1);
  }
  deleteRow(r) {
    for (const grid of ['data', 'notes', 'formats']) this[grid].splice(r - 1, 1);
  }
  deleteRows(r, n) {
    for (const grid of ['data', 'notes', 'formats']) this[grid].splice(r - 1, n);
  }
  insertRowsBefore(r, n) {
    for (const grid of ['data', 'notes', 'formats']) {
      this[grid].splice(r - 1, 0, ...Array.from({ length: n }, () => Array(this.width).fill('')));
    }
  }
  setFrozenRows(n) { this.frozen = n; return this; }
  // Row heights belong to row positions, as in Sheets: sorting moves the text, not the heights.
  setRowHeightsForced(row, count, px) {
    this.heights = this.heights || {};
    for (let r = row; r < row + count; r++) this.heights[r] = px;
    return this;
  }
  getRange(row, col, nr = 1, nc = 1) { return new FakeRange(this, row, col, nr, nc); }
  // Rows as objects keyed by header, for readable assertions.
  rows() {
    return this.data.slice(1).map((r) => Object.fromEntries(HEADERS.map((h, i) => [h, r[i]])));
  }
}

class FakeRange {
  constructor(s, row, col, nr, nc) { Object.assign(this, { s, row, col, nr, nc }); }
  cells(fn) {
    this.s.ensure(this.row - 2 + this.nr, this.col - 2 + this.nc);
    for (let r = 0; r < this.nr; r++) for (let c = 0; c < this.nc; c++) fn(this.row - 1 + r, this.col - 1 + c, r, c);
  }
  getSheet() { return this.s; }
  getRow() { return this.row; }
  getColumn() { return this.col; }
  getNumRows() { return this.nr; }
  getNumColumns() { return this.nc; }
  setValues(v) { this.cells((r, c, i, j) => { this.s.data[r][c] = v[i][j]; }); return this; }
  getNotes() {
    const out = [];
    for (let r = 0; r < this.nr; r++) out.push(this.s.notes[this.row - 1 + r].slice(this.col - 1, this.col - 1 + this.nc));
    return out;
  }
  getValue() { return this.s.data[this.row - 1][this.col - 1]; }
  getValues() {
    const out = [];
    for (let r = 0; r < this.nr; r++) out.push(this.s.data[this.row - 1 + r].slice(this.col - 1, this.col - 1 + this.nc));
    return out;
  }
  setValue(v) { this.cells((r, c) => { this.s.data[r][c] = v; }); return this; }
  setFontWeight(w) { return this; }
  setNumberFormat(f) { this.cells((r, c) => { this.s.formats[r][c] = f; }); return this; }
  setWrapStrategy(w) { this.s.wraps = this.s.wraps || {}; this.cells((r, c) => { this.s.wraps[`${r},${c}`] = w; }); return this; }
  getNote() { return this.s.notes[this.row - 1][this.col - 1]; }
  setNote(n) { this.s.notes[this.row - 1][this.col - 1] = n; return this; }
  clearNote() { this.cells((r, c) => { this.s.notes[r][c] = ''; }); return this; }
  sort({ column, ascending }) {
    const start = this.row - 1, end = start + this.nr;
    const idx = [];
    for (let i = start; i < end; i++) idx.push(i);
    const key = (i) => { const v = this.s.data[i][column - 1]; return v instanceof Date ? v.getTime() : new Date(v).getTime() || 0; };
    idx.sort((a, b) => (ascending ? 1 : -1) * (key(a) - key(b)) || a - b);  // stable, like Sheets
    for (const grid of ['data', 'notes', 'formats']) {
      const moved = idx.map((i) => this.s[grid][i]);
      moved.forEach((r, k) => { this.s[grid][start + k] = r; });
    }
    return this;
  }
}

// A Gmail message. `from` is the raw From header, e.g. 'Acme Hiring <jobs@acme.com>' or a bare address.
let messageCount = 0;
function message({ from, subject, body, date = new Date(2026, 11, 4, 9, 30), id = 'msg' + ++messageCount }) {
  return {
    getId: () => id,
    getFrom: () => from,
    getSubject: () => subject,
    getPlainBody: () => body,
    getDate: () => date,
  };
}

// Runs emails through handleMessage() against a sheet; returns the sheet and the script context.
function sync(rows, emails, props) {
  const gs = loadScript(props);
  const sheet = new FakeSheet(rows);
  gs.loadColumns(sheet);
  for (const e of emails) gs.handleMessage(sheet, message(e));
  return { sheet, gs };
}

// You typing into the sheet: sets the cells, then runs the script's onEdit as Sheets would.
// (Sheets never runs onEdit for the script's own writes, so the tests don't either.)
function typeIn(gs, sheet, row, col, values) {
  const vals = Array.isArray(values) ? values : [[values]];
  const range = sheet.getRange(row, col, vals.length, vals[0].length);
  const old = vals.length === 1 && vals[0].length === 1 ? sheet.getRange(row, col).getValue() : undefined;
  range.setValues(vals);
  gs.onEdit({ range, source: sheet.getParent(), oldValue: old });
}

module.exports = { loadScript, FakeSheet, FakeSpreadsheet, message, sync, typeIn, HEADERS };
