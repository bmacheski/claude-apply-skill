#!/usr/bin/env node
// Draws the tracker diagram in the README as two SVGs, one for GitHub's light theme and one for its dark theme.
// Edit the boxes or arrows below, then run: node docs/tracker-flow.js
const fs = require('fs');
const path = require('path');

const W = 680, H = 560;
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";

// x, y, width, height, title, subtitle, kind ('claude', 'script' or 'plain')
const BOXES = [
  [40, 40, 180, 56, '/apply', 'Adds row as Applied', 'claude'],
  [250, 40, 180, 56, 'Gmail inbox', 'Job emails arrive', 'plain'],
  [250, 130, 180, 56, 'Jobs label', 'Filter + tracked names', 'script'],
  [460, 130, 180, 56, 'Claude review', 'Answers unclear emails', 'claude'],
  [250, 220, 180, 56, 'Email sync', 'Hourly on weekdays', 'script'],
  [460, 220, 180, 56, 'Posting check', 'Still live or removed?', 'script'],
  [40, 330, 600, 70, 'Applications sheet', 'Applied → Interviewing, Rejected or Posting removed', 'plain'],
  [40, 440, 180, 56, 'Activity tab', 'Every change and why', 'plain'],
  [250, 440, 180, 56, 'Activity audit', 'Weekday evenings', 'claude'],
  [460, 440, 180, 56, 'GitHub', 'Fix PR for you to review', 'plain'],
];

// SVG path data; 'both' puts an arrowhead at each end.
const ARROWS = [
  ['M130 96 V326'],
  ['M340 96 V126'],
  ['M340 186 V216'],
  ['M340 276 V326'],
  ['M430 248 H456'],
  ['M550 276 V326'],
  ['M644 158 H660 V365 H644', 'both'],
  ['M130 400 V436'],
  ['M224 468 H246', 'both'],
  ['M430 468 H456'],
];

const THEMES = {
  light: {
    plain: ['#f6f8fa', '#d1d9e0', '#1f2328', '#59636e'],
    claude: ['#EEEDFE', '#534AB7', '#3C3489', '#534AB7'],
    script: ['#E1F5EE', '#0F6E56', '#085041', '#0F6E56'],
    line: '#59636e', legend: '#59636e',
  },
  dark: {
    plain: ['#151b23', '#3d444d', '#f0f6fc', '#9198a1'],
    claude: ['#3C3489', '#7F77DD', '#EEEDFE', '#CECBF6'],
    script: ['#085041', '#1D9E75', '#E1F5EE', '#9FE1CB'],
    line: '#9198a1', legend: '#9198a1',
  },
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function svg(t) {
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}" role="img">`);
  out.push('<title>How the job tracker sheet gets filled and updated</title>');
  out.push(`<defs><marker id="a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M2 1L8 5L2 9" fill="none" stroke="${t.line}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>`);
  for (const [d, both] of ARROWS) {
    out.push(`<path d="${d}" fill="none" stroke="${t.line}" stroke-width="1"${both ? ' marker-start="url(#a)"' : ''} marker-end="url(#a)"/>`);
  }
  for (const [x, y, w, h, title, sub, kind] of BOXES) {
    const [fill, stroke, ink, soft] = t[kind];
    const cx = x + w / 2, mid = y + h / 2;
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`);
    out.push(`<text x="${cx}" y="${mid - 9}" text-anchor="middle" dominant-baseline="central" font-size="14" font-weight="600" fill="${ink}">${esc(title)}</text>`);
    out.push(`<text x="${cx}" y="${mid + 11}" text-anchor="middle" dominant-baseline="central" font-size="12" fill="${soft}">${esc(sub)}</text>`);
  }
  [[40, 'Claude', 'claude'], [130, 'Apps Script', 'script']].forEach(([x, name, kind]) => {
    out.push(`<rect x="${x}" y="${H - 26}" width="12" height="12" rx="2" fill="${t[kind][0]}" stroke="${t[kind][1]}" stroke-width="1"/>`);
    out.push(`<text x="${x + 20}" y="${H - 20}" dominant-baseline="central" font-size="12" fill="${t.legend}">${name}</text>`);
  });
  out.push('</svg>');
  return out.join('\n') + '\n';
}

for (const name of Object.keys(THEMES)) {
  const file = path.join(__dirname, `tracker-flow-${name}.svg`);
  fs.writeFileSync(file, svg(THEMES[name]));
  console.log('wrote', path.relative(process.cwd(), file));
}
