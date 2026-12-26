#!/usr/bin/env node
// Cross-Sensor Physical Domain Transfer & Online Recalibration Benchmark CLI.
// Supports --json, --latex, and --html <FILE> [--force] (zero-script CSP SVG report).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Transfer = require('../src/transfer');

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatMarkdown(rep) {
  const rows = rep.sensors.map(s =>
    `| ${s.label} | ${s.naive.measured_N} N (err ${s.naive.force_err_N} N, ${s.naive.decision_ok ? 'PASS' : 'FAIL'}) | **${s.canonical_transfer.measured_N} N** (err ${s.canonical_transfer.force_err_N} N, **${s.canonical_transfer.decision_ok ? 'PASS' : 'FAIL'}**) | ${s.recal_status} |`
  );
  return [
    `# Cross-Sensor Physical Transfer & Online Recalibration (canonical=${rep.canonical_grid}, true=${rep.true_normal_N} N)`,
    '',
    '| Heterogeneous Sensor | Naive Transfer | **Canonical + Recalibrator** | Recal Status |',
    '|---|---|---|---|',
    ...rows,
    '',
    `- **Naive Transfer**: ${rep.summary.naive_transfer.passed}/${rep.summary.naive_transfer.total} (${rep.summary.naive_transfer.agreement_pct}%), mean force MAE = ${rep.summary.naive_transfer.mean_force_mae_N} N`,
    `- **Physical Canonical Transfer**: **${rep.summary.physical_canonical_transfer.passed}/${rep.summary.physical_canonical_transfer.total} (${rep.summary.physical_canonical_transfer.agreement_pct}%)**, mean force MAE = **${rep.summary.physical_canonical_transfer.mean_force_mae_N} N**`,
    '',
    `> ${rep.disclaimer}`
  ].join('\n');
}

function formatLatex(rep) {
  const rows = rep.sensors.map(s =>
    `    ${s.id.replace(/_/g, '\\_')} & ${s.grid} & ${s.naive.force_err_N}\\,N & \\textbf{${s.canonical_transfer.force_err_N}\\,N} & ${s.canonical_transfer.cop_shift_mm}\\,mm \\\\`
  );
  return [
    '\\begin{table}[t]',
    '  \\centering',
    `  \\caption{Cross-Sensor Physical Transfer Force Error Across Heterogeneous Arrays (Canonical ${rep.canonical_grid}).}`,
    '  \\begin{tabular}{lcccc}',
    '    \\toprule',
    '    Sensor Archetype & Grid & Naive MAE & \\textbf{Canonical + Recal} & CoP Shift \\\\',
    '    \\midrule',
    ...rows,
    '    \\midrule',
    `    \\textbf{Mean / Agreement} & 4 sensors & ${rep.summary.naive_transfer.mean_force_mae_N}\\,N (${rep.summary.naive_transfer.agreement_pct}\\%) & \\textbf{${rep.summary.physical_canonical_transfer.mean_force_mae_N}\\,N (${rep.summary.physical_canonical_transfer.agreement_pct}\\%)} & -- \\\\`,
    '    \\bottomrule',
    '  \\end{tabular}',
    '\\end{table}'
  ].join('\n');
}

function buildHtmlReport(rep) {
  const W = 760, H = 260, padL = 230, padR = 60, padT = 32, rowH = 50;
  const maxErr = Math.max(1.5, ...rep.sensors.map(s => s.naive.force_err_N));
  const barW = W - padL - padR;
  const bars = rep.sensors.map((s, i) => {
    const y = padT + i * rowH;
    const nw = Math.max(3, (s.naive.force_err_N / maxErr) * barW);
    const xw = Math.max(3, (s.canonical_transfer.force_err_N / maxErr) * barW);
    return `
      <text x="${padL - 10}" y="${y + 16}" text-anchor="end" fill="#e2e8f0" font-size="11.5" font-weight="600">${esc(s.label)}</text>
      <rect x="${padL}" y="${y + 4}" width="${nw.toFixed(1)}" height="13" rx="3" fill="#f59e0b"/>
      <text x="${(padL + nw + 6).toFixed(1)}" y="${y + 14}" fill="#fbbf24" font-size="10">Naive: ${s.naive.force_err_N} N</text>
      <rect x="${padL}" y="${y + 21}" width="${xw.toFixed(1)}" height="13" rx="3" fill="#10b981"/>
      <text x="${(padL + xw + 6).toFixed(1)}" y="${y + 31}" fill="#34d399" font-size="10">Canonical: ${s.canonical_transfer.force_err_N} N (${esc(s.recal_status)})</text>`;
  }).join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"/>
<title>Tactile Grip Lab · Cross-Sensor Transfer &amp; Recalibration Report</title>
<style>
  body{margin:0;padding:24px;background:#070b14;color:#e2e8f0;font:14px/1.5 system-ui,-apple-system,sans-serif}
  h1{margin:0 0 6px;font-size:20px}
  .sub{color:#94a3b8;margin:0 0 18px}
  .card{background:#0b1120;border:1px solid #1e293b;border-radius:10px;padding:16px;max-width:820px}
  svg{width:100%;height:auto;display:block}
  footer{margin-top:16px;color:#64748b;font-size:12px}
</style>
</head>
<body>
  <h1>Tactile Grip Lab · Cross-Sensor Physical Transfer &amp; Online Recalibration</h1>
  <p class="sub">Canonical Grid: ${esc(rep.canonical_grid)} · Naive Agreement: ${rep.summary.naive_transfer.agreement_pct}% (MAE ${rep.summary.naive_transfer.mean_force_mae_N} N) · <b>Canonical + Recalibrator: ${rep.summary.physical_canonical_transfer.agreement_pct}% (MAE ${rep.summary.physical_canonical_transfer.mean_force_mae_N} N)</b></p>
  <div class="card">
    <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Cross-sensor normal force MAE comparison">
      <rect x="0" y="0" width="${W}" height="${H}" rx="8" fill="#0d1424" stroke="#24324a"/>
      <text x="${padL}" y="20" fill="#cbd5e1" font-size="12" font-weight="600">Normal Force Error Across Heterogeneous Sensors (Lower is Better)</text>
      ${bars}
    </svg>
  </div>
  <footer>Zero-script offline CSP report · ${esc(rep.disclaimer)}</footer>
</body>
</html>\n`;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const rep = Transfer.runTransferBenchmark();
  const htmlIdx = args.indexOf('--html');
  if (htmlIdx >= 0 && args[htmlIdx + 1]) {
    const outPath = path.resolve(args[htmlIdx + 1]);
    if (!args.includes('--force') && fs.existsSync(outPath)) {
      console.error(`Refusing to overwrite existing file: ${outPath} (pass --force)`);
      process.exitCode = 1;
    } else {
      fs.writeFileSync(outPath, buildHtmlReport(rep), 'utf8');
      console.log(`wrote zero-script transfer SVG report to ${outPath}`);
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
