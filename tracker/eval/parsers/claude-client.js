// Asks Claude about one saved email through the tracker script's own askClaude(): the same system prompt, schema, model
// settings and answer format the script uses in production. Only the HTTP call is swapped: UrlFetchApp.fetch is
// synchronous in Apps Script, so here it runs in a child process. The answer then goes through applyReview(),
// so the eval scores Claude exactly as the script would use it.
//
//   ANTHROPIC_API_KEY  required; `npm run eval:compare` asks for it. Never printed or saved.
//   CLAUDE_MODEL       default: the script's own default (CLAUDE_MODEL in Claude.gs)
//
// Not a dependency of the tracker script or the tests: only the eval parsers in this folder use it.
const { execFileSync } = require('child_process');
const { loadScript } = require('../../test/harness');

// Read from the environment only (eval/compare.js asks for it and passes it to its own runs). Never printed or saved.
const KEY = (process.env.ANTHROPIC_API_KEY || '').trim();
if (!KEY) {
  console.error('No API key: run `npm run eval:compare`, which asks for it, or set ANTHROPIC_API_KEY.');
  process.exit(2);
}

// The child does one fetch and prints {code, text}. The request (with the key header) goes in on stdin, never argv.
const CHILD = `let s='';process.stdin.on('data',d=>s+=d).on('end',async()=>{const {url,opts}=JSON.parse(s);
try{const r=await fetch(url,{method:(opts.method||'get').toUpperCase(),headers:{...opts.headers,'content-type':opts.contentType||'application/json'},body:opts.payload});
process.stdout.write(JSON.stringify({code:r.status,text:await r.text()}));}catch(e){process.stdout.write(JSON.stringify({code:0,text:String(e)}));}});`;

const stats = { calls: 0, ms: 0, failed: 0, input: 0, output: 0 };
const gs = loadScript();
const MODEL = process.env.CLAUDE_MODEL || gs.CLAUDE_MODEL;
gs.UrlFetchApp = {
  fetch(url, opts) {
    const t = Date.now();
    const out = JSON.parse(execFileSync(process.execPath, ['-e', CHILD], { input: JSON.stringify({ url, opts }), maxBuffer: 5e7 }).toString());
    stats.ms += Date.now() - t;
    try { const u = JSON.parse(out.text).usage || {}; stats.input += u.input_tokens || 0; stats.output += u.output_tokens || 0; } catch (e) { /* not JSON */ }
    if (out.code === 0) throw new Error(out.text);
    return { getResponseCode: () => out.code, getContentText: () => out.text };
  },
};

process.on('exit', () => {
  if (!stats.calls) return;
  // stderr, so --json output stays clean.
  console.error(`\nClaude ${MODEL}: ${stats.calls} calls, ${(stats.ms / stats.calls / 1000).toFixed(1)} s average, ` +
    `${stats.input} input + ${stats.output} output tokens` + (stats.failed ? `, ${stats.failed} without an answer` : ''));
});

// One saved email (as Review Text holds it) -> a review answer string, or an unclear answer when Claude gave none.
function reviewAnswer(entry) {
  stats.calls++;
  const r = gs.askClaude(KEY, MODEL, [entry]);
  if (!r.answers) { stats.failed++; return JSON.stringify([{ unclear: r.why || 'no answer' }]); }
  return JSON.stringify(r.answers);
}

module.exports = { reviewAnswer, MODEL };
