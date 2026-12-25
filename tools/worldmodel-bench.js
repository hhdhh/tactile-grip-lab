#!/usr/bin/env node
// Short-Horizon Tactile Predictive World Model & Latency-Compensated MPC Benchmark CLI.
// Supports --json, --latex, and --html <FILE> [--force] (zero-script CSP SVG fan-chart report).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const WorldModel = require('../src/worldmodel');

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatMarkdown(rep) {
  const rows = rep.scenarios.map(s => {
    const o = s.results.open_loop;
    const r = s.results.reactive_advisor;
    const m = s.results.predictive_mpc;
    const fmt = x => s.expect_infeasible
      ? (x.passed ? `PASS (infeasible@${x.first_infeasible_ms}ms, 0 crush)` : `FAIL (crush=${x.overpressure_frames})`)
      : (x.passed ? `PASS (minR=${x.min_reserve_N}N)` : (x.survived ? `CRUSH(${x.overpressure_frames}f)` : `DROP@${x.drop_time_ms}ms`));
    return `| ${s.label} | ${fmt(o)} | ${fmt(r)} | **${fmt(m)}** | ${s.mpc_lead_over_reactive_ms !== null ? `+${s.mpc_lead_over_reactive_ms} ms` : 'fail-closed'} |`;
  });
  return [
    `# Tactile World Model & Latency-Compensated MPC Benchmark (latency=${rep.latency_ms} ms)`,
    '',
    '| Scenario | Open-Loop | Reactive Advisor | **Predictive MPC (200 ms)** | Lead Time |',
    '|---|---|---|---|---:|',
    ...rows,
    '',
    `- **Open-Loop**: ${rep.summary.open_loop.passed}/${rep.summary.open_loop.total} (${rep.summary.open_loop.pass_rate_pct}%)`,
    `- **Reactive Advisor**: ${rep.summary.reactive_advisor.passed}/${rep.summary.reactive_advisor.total} (${rep.summary.reactive_advisor.pass_rate_pct}%)`,
    `- **Predictive MPC**: **${rep.summary.predictive_mpc.passed}/${rep.summary.predictive_mpc.total} (${rep.summary.predictive_mpc.pass_rate_pct}%)**, mean preemptive lead over reactive: **+${rep.summary.predictive_mpc.mean_lead_over_reactive_ms} ms**`,
    '',
    `> ${rep.disclaimer}`
  ].join('\n');
}

function formatLatex(rep) {
  const rows = rep.scenarios.map(s => {
    const o = s.results.open_loop;
    const r = s.results.reactive_advisor;
    const m = s.results.predictive_mpc;
    const lead = s.mpc_lead_over_reactive_ms !== null ? `+${s.mpc_lead_over_reactive_ms}` : '--';
    return `    ${s.id.replace(/_/g, '\\_')} & ${o.passed ? 'Pass' : 'Fail'} & ${r.passed ? 'Pass' : 'Fail'} (${r.min_reserve_N}\\,N) & \\textbf{${m.passed ? 'Pass' : 'Fail'}} (${m.min_reserve_N}\\,N) & ${lead} \\\\`;
  });
  return [
    '\\begin{table}[t]',
    '  \\centering',
    `  \\caption{Short-Horizon Tactile World Model MPC vs. Reactive Control Under ${rep.latency_ms}\\,ms Actuation Latency.}`,
    '  \\begin{tabular}{lcccc}',
    '    \\toprule',
    '    Scenario & Open-Loop & Reactive Advisor & \\textbf{Predictive MPC} & Lead (ms) \\\\',
    '    \\midrule',
    ...rows,
    '    \\midrule',
    `    \\textbf{Pass Rate} & ${rep.summary.open_loop.pass_rate_pct}\\% & ${rep.summary.reactive_advisor.pass_rate_pct}\\% & \\textbf{${rep.summary.predictive_mpc.pass_rate_pct}\\%} & \\textbf{+${rep.summary.predictive_mpc.mean_lead_over_reactive_ms}\\,ms} \\\\`,
    '    \\bottomrule',
    '  \\end{tabular}',
    '\\end{table}'
  ].join('\n');
}

function buildTraceSvg(sc) {
  const W = 440, H = 190, padL = 42, padR = 14, padT = 24, padB = 26;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const react = sc.traces.reactive_advisor;
  const mpc = sc.traces.predictive_mpc;
  const maxT = Math.max(1, mpc[mpc.length - 1]?.t_ms ?? 2000);
  const allR = [...react.map(p => p.reserve_N), ...mpc.map(p => p.reserve_N), -0.6, 1.8];
  const minY = Math.min(...allR, -0.6);
  const maxY = Math.max(...allR, 1.8);
  const sx = t => padL + (t / maxT) * plotW;
  const sy = y => padT + plotH - ((y - minY) / Math.max(0.1, maxY - minY)) * plotH;
  const zeroY = sy(0);

  const line = (pts, key, color, dash = '') => {
    const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.t_ms).toFixed(1)},${sy(p[key]).toFixed(1)}`).join(' ');
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="2"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
  };

  // Highlight predictive lookahead band (min_hold_reserve vs mpc_reserve)
  const bandPts = mpc.map(p => `${sx(p.t_ms).toFixed(1)},${sy(p.reserve_N).toFixed(1)}`)
    .concat([...mpc].reverse().map(p => `${sx(p.t_ms).toFixed(1)},${sy(p.min_hold_reserve_N ?? p.reserve_N).toFixed(1)}`));

  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(sc.label)}">
    <rect x="0" y="0" width="${W}" height="${H}" rx="8" fill="#0d1424" stroke="#24324a"/>
    <text x="${padL}" y="16" fill="#e2e8f0" font-size="11" font-weight="600">${esc(sc.label)}</text>
    <rect x="${padL}" y="${zeroY.toFixed(1)}" width="${plotW}" height="${Math.max(0, padT + plotH - zeroY).toFixed(1)}" fill="rgba(239,68,68,0.12)"/>
    <line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" stroke="#ef4444" stroke-dasharray="4 3" stroke-width="1"/>
    <polygon points="${bandPts.join(' ')}" fill="rgba(56,189,248,0.14)"/>
    ${line(react, 'reserve_N', '#f59e0b', '5 3')}
    ${line(mpc, 'reserve_N', '#10b981')}
    <text x="6" y="${(zeroY + 3).toFixed(1)}" fill="#f87171" font-size="9">0 N</text>
    <text x="6" y="${padT + 8}" fill="#94a3b8" font-size="9">${maxY.toFixed(1)}N</text>
    <text x="${W - padR - 58}" y="${H - 8}" fill="#94a3b8" font-size="9">${(maxT / 1000).toFixed(1)} s</text>
    <text x="${padL}" y="${H - 8}" fill="#10b981" font-size="9">■ MPC</text>
    <text x="${padL + 44}" y="${H - 8}" fill="#f59e0b" font-size="9">--- Reactive</text>
    <text x="${padL + 114}" y="${H - 8}" fill="#38bdf8" font-size="9">▒ 200ms Lookahead Band</text>
  </svg>`;
}

function buildHtmlReport(rep) {
  const cards = rep.scenarios.map(s => {
    const r = s.results.reactive_advisor;
    const m = s.results.predictive_mpc;
    const rTag = r.passed ? 'PASS' : (r.survived ? `CRUSH(${r.overpressure_frames}f)` : `DROP@${r.drop_time_ms}ms`);
    return `<section class="card">
      ${buildTraceSvg(s)}
      <p class="meta">Reactive: <b>${rTag}</b> (minR=${r.min_reserve_N} N) ·
      MPC: <b class="ok">${m.passed ? 'PASS' : 'FAIL'}</b> (minR=${m.min_reserve_N} N${s.mpc_lead_over_reactive_ms !== null ? `, lead +${s.mpc_lead_over_reactive_ms} ms` : ', fail-closed'})</p>
    </section>`;
  }).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"/>
<title>Tactile Grip Lab · Short-Horizon World Model &amp; Latency-Compensated MPC Report</title>
<style>
  body{margin:0;padding:24px;background:#070b14;color:#e2e8f0;font:14px/1.5 system-ui,-apple-system,sans-serif}
  h1{margin:0 0 6px;font-size:20px}
  .sub{color:#94a3b8;margin:0 0 18px}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(450px,1fr));gap:16px}
  .card{background:#0b1120;border:1px solid #1e293b;border-radius:10px;padding:12px}
  .meta{margin:8px 2px 0;font-size:12px;color:#cbd5e1}
  .ok{color:#34d399}
  footer{margin-top:18px;color:#64748b;font-size:12px}
</style>
</head>
<body>
  <h1>Tactile Grip Lab · Short-Horizon Predictive World Model (75 ms Latency)</h1>
  <p class="sub">Open-Loop: ${rep.summary.open_loop.pass_rate_pct}% · Reactive Advisor: ${rep.summary.reactive_advisor.pass_rate_pct}% · <b>Predictive MPC: ${rep.summary.predictive_mpc.pass_rate_pct}% (+${rep.summary.predictive_mpc.mean_lead_over_reactive_ms} ms mean lead)</b></p>
  <div class="grid">${cards}</div>
  <footer>Zero-script offline CSP report · ${esc(rep.disclaimer)}</footer>
</body>
</html>\n`;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const rep = WorldModel.runWorldModelBenchmark();
  const htmlIdx = args.indexOf('--html');
  if (htmlIdx >= 0 && args[htmlIdx + 1]) {
    const outPath = path.resolve(args[htmlIdx + 1]);
    if (!args.includes('--force') && fs.existsSync(outPath)) {
      console.error(`Refusing to overwrite existing file: ${outPath} (pass --force)`);
      process.exitCode = 1;
    } else {
      fs.writeFileSync(outPath, buildHtmlReport(rep), 'utf8');
      console.log(`wrote zero-script worldmodel SVG report to ${outPath}`);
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
