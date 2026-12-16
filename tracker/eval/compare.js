// Compares the regex with Claude on the labeled emails: runs the plain eval and the three Claude modes, one after
// another, and saves everything they print to claude-eval-results.txt in the system temp folder.
//
//   npm run eval:compare                              asks for the API key (hidden input)
//   npm run eval:compare -- --model=claude-haiku-5-5   compares another model
//   npm run eval:compare -- --only=production,names   only the runs whose label contains one of these words
//
// The key is read from ANTHROPIC_API_KEY if it's set, otherwise typed at a hidden prompt, so it never lands in
// shell history. It's passed only to the eval runs started here, never printed and never written to a file.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const OUT = path.join(os.tmpdir(), 'claude-eval-results.txt');
const RUNS = [
  ['code only', []],
  ['Claude only', ['--parser=eval/parsers/claude.js', '--no-fallback']],
  ['Claude first, code as fallback', ['--parser=eval/parsers/claude.js']],
  ['code first, Claude review (production)', ['--parser=eval/parsers/hybrid-claude.js']],
  ['code decides, Claude names company and role', ['--parser=eval/parsers/extract-claude.js']],
];
const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').slice(name.length + 3);
const model = arg('model');
const only = arg('only').toLowerCase().split(',').filter(Boolean);

// Reads one line without echoing it. Handles a pasted key, Backspace, and Ctrl-C.
function askHidden(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      console.error('No terminal to ask for the key in: set ANTHROPIC_API_KEY instead.');
      process.exit(2);
    }
    process.stdout.write(question);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          // Terminals wrap a paste in ESC[200~ ... ESC[201~ markers, and the ESC itself is dropped below. An API key
          // is only letters, digits, - and _, so keep just those.
          resolve(value.replace(/\[20[01]~/g, '').replace(/[^A-Za-z0-9_-]/g, ''));
          return;
        }
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(130); }
        if (ch === '\u0008' || ch === '\u007f') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

function run(label, args, env) {
  return new Promise((resolve) => {
    const header = `\n===== ${label} =====\n`;
    process.stdout.write(header);
    fs.appendFileSync(OUT, header);
    const child = spawn(process.execPath, ['eval/run.js', ...args], { cwd: path.join(__dirname, '..'), env });
    const write = (d) => { process.stdout.write(d); fs.appendFileSync(OUT, d); };
    child.stdout.on('data', write);
    child.stderr.on('data', write);
    child.on('close', resolve);
  });
}

(async () => {
  const key = (process.env.ANTHROPIC_API_KEY || '').trim() || await askHidden('Paste your Anthropic API key and press Enter (input is hidden): ');
  if (!key) { console.error('No key entered.'); process.exit(1); }
  // Check the key once before the runs, so a bad paste fails here instead of as 72 refused calls per run.
  const check = await fetch('https://api.anthropic.com/v1/models?limit=1', {
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
  }).catch((e) => ({ status: 0, statusText: String(e) }));
  if (check.status !== 200) {
    console.error(`The API didn't accept the key (HTTP ${check.status}${check.status === 401 ? ': not a valid key' : ''}). ` +
      `It looked like ${key.length} characters${key.startsWith('sk-ant-') ? '' : ", and didn't start with sk-ant-"}. Nothing was run.`);
    process.exit(1);
  }
  console.log('Key accepted.');
  const env = { ...process.env, ANTHROPIC_API_KEY: key };
  if (model) env.CLAUDE_MODEL = model;

  fs.writeFileSync(OUT, `Claude eval run ${new Date().toLocaleString()}${model ? `, model ${model}` : ''}\n`);
  for (const [label, args] of RUNS) {
    if (!only.length || only.some((w) => label.toLowerCase().includes(w))) await run(label, args, env);
  }
  console.log(`\nDone. The key was not saved. Results: ${OUT}`);
})();
