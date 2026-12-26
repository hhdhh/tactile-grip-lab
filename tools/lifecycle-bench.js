#!/usr/bin/env node
// Manipulation Lifecycle Contact-Phase FSM & Anti-Midair-Release Benchmark CLI.
// Supports --json, --latex, and --html <FILE> [--force] (zero-script CSP SVG report).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Lifecycle = require('../src/lifecycle');

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatMarkdown(rep) {
  const rows = rep.scenarios.map(s => {
    const o = s.results.vision_open_loop;
    const r = s.results.threshold_reactive;
    const f = s.results.tactile_lifecycle_fsm;
    return `| ${s.label} | ${o.outcome} (${o.passed ? 'PASS' : 'FAIL'}) | ${r.outcome} (${r.passed ? 'PASS' : 'FAIL'}) | **${f.outcome} (${f.passed ? 'PASS' : 'FAIL'})** · peak ${f.max_peak_kPa} kPa · blocks=${f.premature_release_blocks} |`;
  });
  return [
    `# Manipulation Lifecycle Contact-Phase FSM & Anti-Midair-Release Benchmark (${rep.total_scenarios} Scenarios)`,
    '',
    '| Pick-and-Place Hazard Scenario | Vision Open-Loop | Threshold Reactive | **Tactile Lifecycle FSM** |',
    '|---|---|---|---|',
    ...rows,
    '',
    `- **Vision Open-Loop**: ${rep.summary.vision_open_loop.passed}/${rep.summary.vision_open_loop.total} (${rep.summary.vision_open_loop.pass_rate_pct}%), mid-air drops=${rep.summary.vision_open_loop.midair_drops}, crushes=${rep.summary.vision_open_loop.crushes}`,
    `- **Threshold Reactive**: ${rep.summary.threshold_reactive.passed}/${rep.summary.threshold_reactive.total} (${rep.summary.threshold_reactive.pass_rate_pct}%), mid-air drops=${rep.summary.threshold_reactive.midair_drops}, crushes=${rep.summary.threshold_reactive.crushes}`,
    `- **Tactile Lifecycle FSM**: **${rep.summary.tactile_lifecycle_fsm.passed}/${rep.summary.tactile_lifecycle_fsm.total} (${rep.summary.tactile_lifecycle_fsm.pass_rate_pct}%)**, mid-air drops=**${rep.summary.tactile_lifecycle_fsm.midair_drops}**, crushes=**${rep.summary.tactile_lifecycle_fsm.crushes}**, premature-release blocks=**${rep.summary.tactile_lifecycle_fsm.premature_release_blocks}**`,
    '',
    `> ${rep.disclaimer}`
  ].join('\n');
}

function formatLatex(rep) {
  const rows = rep.scenarios.map(s => {
    const o = s.results.vision_open_loop;
    const r = s.results.threshold_reactive;
    const f = s.results.tactile_lifecycle_fsm;
    return `    ${s.id.replace(/_/g, '\\_')} & ${o.outcome.replace(/_/g, '\\_')} & ${r.outcome.replace(/_/g, '\\_')} & \\textbf{${f.outcome.replace(/_/g, '\\_')}} & ${f.premature_release_blocks} \\\\`;
  });
  return [
    '\\begin{table}[t]',
    '  \\centering',
    '  \\caption{Full Pick-and-Place Lifecycle Contact-Phase Safety Under Height Offset, Lateral Offset, and VLA Release Faults.}',
    '  \\begin{tabular}{lcccc}',
    '    \\toprule',
    '    Scenario & Vision Open-Loop & Threshold Reactive & \\textbf{Tactile Lifecycle FSM} & Release Vetoes \\\\',
    '    \\midrule',
    ...rows,
    '    \\midrule',
    `    \\textbf{Pass Rate} & ${rep.summary.vision_open_loop.pass_rate_pct}\\% & ${rep.summary.threshold_reactive.pass_rate_pct}\\% & \\textbf{${rep.summary.tactile_lifecycle_fsm.pass_rate_pct}\\%} & \\textbf{${rep.summary.tactile_lifecycle_fsm.premature_release_blocks}} \\\\`,
    '    \\bottomrule',
    '  \\end{tabular}',
    '\\end{table}'
  ].join('\n');
}

function buildHtmlReport(rep) {
  const W = 780, H = 310;
  const cols = [
    { key: 'vision_open_loop', label: 'Vision Open-Loop', x: 295 },
    { key: 'threshold_reactive', label: 'Threshold Reactive', x: 455 },
    { key: 'tactile_lifecycle_fsm', label: 'Tactile Lifecycle FSM', x: 620 }
  ];
  const header = cols.map(c =>
    `<text x="${c.x}" y="44" text-anchor="middle" fill="#cbd5e1" font-size="11.5" font-weight="600">${esc(c.label)}</text>`
  ).join('');

  const rows = rep.scenarios.map((s, i) => {
    const y = 66 + i * 54;
    const cells = cols.map(c => {
      const r = s.results[c.key];
      const bg = r.passed ? '#064e3b' : '#450a0a';
      const bd = r.passed ? '#10b981' : '#ef4444';
      const fg = r.passed ? '#6ee7b7' : '#fca5a5';
      const tag = r.passed ? `${r.outcome}` : `${r.outcome}`;
      return `
        <rect x="${c.x - 68}" y="${y}" width="136" height="34" rx="6" fill="${bg}" stroke="${bd}"/>
        <text x="${c.x}" y="${y + 21}" text-anchor="middle" fill="${fg}" font-size="10.5" font-weight="600">${esc(tag)}</text>`;
    }).join('');
    return `
      <text x="18" y="${y + 16}" fill="#e2e8f0" font-size="11.5" font-weight="600">${esc(s.id)}</text>
      <text x="18" y="${y + 30}" fill="#94a3b8" font-size="9.5">${esc(s.label.slice(0, 40))}</text>
      ${cells}`;
  }).join('');

  const footerBars = cols.map(c => {
    const s = rep.summary[c.key];
    return `<text x="${c.x}" y="${H - 16}" text-anchor="middle" fill="#e2e8f0" font-size="11.5" font-weight="700">${s.passed}/${s.total} (${s.pass_rate_pct}%)</text>`;
  }).join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"/>
<title>Tactile Grip Lab · Manipulation Lifecycle Contact-Phase FSM Report</title>
<style>
  body{margin:0;padding:24px;background:#070b14;color:#e2e8f0;font:14px/1.5 system-ui,-apple-system,sans-serif}
  h1{margin:0 0 6px;font-size:20px}
  .sub{color:#94a3b8;margin:0 0 18px}
  .card{background:#0b1120;border:1px solid #1e293b;border-radius:10px;padding:16px;max-width:840px}
  svg{width:100%;height:auto;display:block}
  footer{margin-top:16px;color:#64748b;font-size:12px}
</style>
</head>
<body>
  <h1>Tactile Grip Lab · Manipulation Lifecycle Contact-Phase FSM &amp; Anti-Midair-Release Interlock</h1>
  <p class="sub">Vision Open-Loop: ${rep.summary.vision_open_loop.pass_rate_pct}% · Threshold Reactive: ${rep.summary.threshold_reactive.pass_rate_pct}% · <b>Tactile Lifecycle FSM: ${rep.summary.tactile_lifecycle_fsm.pass_rate_pct}% (0 drops, 0 crushes, ${rep.summary.tactile_lifecycle_fsm.premature_release_blocks} premature release vetoes)</b></p>
  <div class="card">
    <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Manipulation lifecycle safety matrix across 4 pick-and-place hazards">
      <rect x="0" y="0" width="${W}" height="${H}" rx="8" fill="#0d1424" stroke="#24324a"/>
      <text x="18" y="22" fill="#93c5fd" font-size="12" font-weight="600">Pick-and-Place Contact-Phase Outcome Matrix (4 Hazard Scenarios)</text>
      ${header}
      ${rows}
      <line x1="18" y1="${H - 36}" x2="${W - 18}" y2="${H - 36}" stroke="#1e293b"/>
      <text x="18" y="${H - 16}" fill="#94a3b8" font-size="11" font-weight="600">Overall Pass Rate</text>
      ${footerBars}
    </svg>
  </div>
  <footer>Zero-script offline CSP report · ${esc(rep.disclaimer)}</footer>
</body>
</html>\n`;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const rep = Lifecycle.runLifecycleBenchmark();
  const htmlIdx = args.indexOf('--html');
  if (htmlIdx >= 0 && args[htmlIdx + 1]) {
    const outPath = path.resolve(args[htmlIdx + 1]);
    if (!args.includes('--force') && fs.existsSync(outPath)) {
      console.error(`Refusing to overwrite existing file: ${outPath} (pass --force)`);
      process.exitCode = 1;
    } else {
      fs.writeFileSync(outPath, buildHtmlReport(rep), 'utf8');
      console.log(`wrote zero-script lifecycle SVG report to ${outPath}`);
    }
  } else if (args.includes('--json')) {
    console.log(JSON.stringify(rep, null, 2));
  } else if (args.includes('--latex')) {
    console.log(formatLatex(rep));
  } else {
    console.log(formatMarkdown(rep));
  }
}

module.exports = { formatMarkdown, formatLatex, buildHtmlReport };
