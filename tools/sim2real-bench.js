#!/usr/bin/env node
// CLI & publication-grade SVG / LaTeX report generator for Sim-to-Real Domain Randomization Stress Suite.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Sim2Real = require('../src/sim2real');

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function formatMarkdown(rep) {
  const lines = [
    `# Tactile Sim-to-Real Stress Suite · 硬件域随机化蒙特卡洛评测 (seed=${rep.seed}, ${rep.total_episodes} episodes)`,
    '',
    '| Hardware Perturbation Regime | Open-Loop Fixed | Static Nominal Advisor | **Adaptive + CBF Shield** | Shield p95 Slip |',
    '|---|---:|---:|---:|---:|'
  ];
  for (const r of rep.regimes) {
    const o = r.policies.open_loop;
    const s = r.policies.static_advisor;
    const a = r.policies.adaptive_shielded;
    lines.push(
      `| ${r.label_zh} | ${o.survival_rate_pct}% [${o.wilson_ci95_pct[0]}, ${o.wilson_ci95_pct[1]}] | ${s.survival_rate_pct}% [${s.wilson_ci95_pct[0]}, ${s.wilson_ci95_pct[1]}] | **${a.survival_rate_pct}% [${a.wilson_ci95_pct[0]}, ${a.wilson_ci95_pct[1]}]** | ${a.p95_slip_mm} mm |`
    );
  }
  const ov = rep.overall;
  lines.push(
    `| **Overall (${ov.adaptive_shielded.trials} paired trials)** | **${ov.open_loop.survival_rate_pct}%** | **${ov.static_advisor.survival_rate_pct}%** | **${ov.adaptive_shielded.survival_rate_pct}% [${ov.adaptive_shielded.wilson_ci95_pct[0]}, ${ov.adaptive_shielded.wilson_ci95_pct[1]}]** | **${ov.adaptive_shielded.worst_p95_slip_mm} mm** |`,
    '',
    '### Transport Latency Degradation Sweep (0–75 ms)',
    '| Latency | Open-Loop | Static Advisor | **Adaptive + CBF Shield** |',
    '|---:|---:|---:|---:|',
    ...rep.latency_sweep.map(row => `| ${row.latency_ms} ms | ${row.open_loop}% | ${row.static_advisor}% | **${row.adaptive_shielded}%** |`),
    '',
    `> ${rep.disclaimer}`
  );
  return lines.join('\n');
}

function formatLatex(rep) {
  const rows = rep.regimes.map(r => {
    const o = r.policies.open_loop, s = r.policies.static_advisor, a = r.policies.adaptive_shielded;
    return `    ${r.label} & ${o.survival_rate_pct}\\% & ${s.survival_rate_pct}\\% & \\textbf{${a.survival_rate_pct}\\%} [${a.wilson_ci95_pct[0]}, ${a.wilson_ci95_pct[1]}] & ${a.p95_slip_mm} \\\\`;
  });
  const ov = rep.overall;
  return [
    '\\begin{table}[t]',
    '  \\centering',
    `  \\caption{Synthetic Sim-to-Real Hardware Perturbation Survival Rates (Wilson 95\\% CI, $N=${ov.adaptive_shielded.trials}$ paired trials, seed ${rep.seed}).}`,
    '  \\begin{tabular}{lcccc}',
    '    \\toprule',
    '    Perturbation Regime & Open-Loop & Static Advisor & Adaptive+Shield (95\\% CI) & p95 Slip (mm) \\\\',
    '    \\midrule',
    ...rows,
    '    \\midrule',
    `    \\textbf{Overall} & ${ov.open_loop.survival_rate_pct}\\% & ${ov.static_advisor.survival_rate_pct}\\% & \\textbf{${ov.adaptive_shielded.survival_rate_pct}\\%} [${ov.adaptive_shielded.wilson_ci95_pct[0]}, ${ov.adaptive_shielded.wilson_ci95_pct[1]}] & ${ov.adaptive_shielded.worst_p95_slip_mm} \\\\`,
    '    \\bottomrule',
    '  \\end{tabular}',
    '\\end{table}'
  ].join('\n');
}

function buildHtmlReport(rep) {
  const W = 860, H = 290, padL = 62, padR = 24, padT = 36, padB = 56;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const y = v => padT + plotH * (1 - v / 100);
  const groupW = plotW / rep.regimes.length;
  const barW = Math.min(34, (groupW - 28) / 3);
  const cols = { open_loop: '#c95b3c', static_advisor: '#d99b38', adaptive_shielded: '#147a72' };

  let bars = '';
  rep.regimes.forEach((r, i) => {
    const gx = padL + i * groupW + 14;
    ['open_loop', 'static_advisor', 'adaptive_shielded'].forEach((k, j) => {
      const val = r.policies[k].survival_rate_pct;
      const bx = gx + j * (barW + 6), by = y(val), bh = Math.max(2, padT + plotH - by);
      bars += `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${cols[k]}"/>`;
      bars += `<text x="${(bx + barW / 2).toFixed(1)}" y="${(by - 5).toFixed(1)}" text-anchor="middle" font-size="10.5" font-family="Consolas,monospace" fill="#173436">${val}%</text>`;
    });
    bars += `<text x="${(gx + barW * 1.5 + 6).toFixed(1)}" y="${H - 24}" text-anchor="middle" font-size="11" fill="#2b4547">${esc(r.label_zh)}</text>`;
  });

  let grid = '';
  for (const t of [0, 25, 50, 75, 100]) {
    const ty = y(t);
    grid += `<line x1="${padL}" y1="${ty.toFixed(1)}" x2="${W - padR}" y2="${ty.toFixed(1)}" stroke="#e3eae7"/>`;
    grid += `<text x="${padL - 8}" y="${(ty + 4).toFixed(1)}" text-anchor="end" font-size="11" font-family="Consolas,monospace" fill="#5a7070">${t}%</text>`;
  }

  // Latency degradation line chart
  const LW = 860, LH = 230, lpL = 62, lpR = 32, lpT = 30, lpB = 40;
  const lx = ms => lpL + (ms / 75) * (LW - lpL - lpR);
  const ly = pct => lpT + (LH - lpT - lpB) * (1 - pct / 100);
  const lineFor = key => {
    const pts = rep.latency_sweep.map(r => `${lx(r.latency_ms).toFixed(1)},${ly(r[key]).toFixed(1)}`).join(' ');
    const dots = rep.latency_sweep.map(r => `<circle cx="${lx(r.latency_ms).toFixed(1)}" cy="${ly(r[key]).toFixed(1)}" r="4.5" fill="${cols[key]}" stroke="#fff" stroke-width="1.5"/>`).join('');
    return `<polyline fill="none" stroke="${cols[key]}" stroke-width="2.6" points="${pts}"/>${dots}`;
  };

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Tactile Grip Lab · Sim-to-Real 硬件扰动域随机化评测报告</title>
<style>body{margin:0;background:#f4f6f2;color:#173234;font:14px/1.6 "Helvetica Neue",Arial,"Noto Sans CJK SC",sans-serif}main{width:min(940px,94%);margin:24px auto 40px}section{background:#fff;border:1px solid #dfe7e4;border-radius:10px;padding:20px 24px;margin-top:16px}h1{margin:0 0 6px;font-size:24px}h2{margin:0 0 12px;font-size:17px;color:#143b3e}svg{width:100%;height:auto;display:block;background:#fbfcfa;border:1px solid #e4ebe8;border-radius:8px}table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}th,td{padding:8px 10px;border-bottom:1px solid #e6ecea;text-align:left}th{background:#f2f7f5}.note{font-size:12.5px;color:#516666;margin-top:12px}</style>
</head><body><main>
<section><h1>Tactile Grip Lab · Sim-to-Real 域随机化压力评测报告</h1>
<p class="note">Seed: ${rep.seed} · 每工况 ${rep.trials_per_regime} 组配对试验（共 ${rep.total_episodes} 次仿真） · 合成硬件扰动预筛工具，不替代物理台架验收。</p></section>
<section><h2>4 类硬件扰动工况存活率对比（含 Wilson 95% 置信区间）</h2>
<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="4类硬件扰动工况存活率对比柱状图">
${grid}${bars}
<g font-size="11" fill="#2c4446">
  <rect x="${padL}" y="10" width="12" height="12" rx="2" fill="#c95b3c"/><text x="${padL + 18}" y="20">开环固定夹力</text>
  <rect x="${padL + 120}" y="10" width="12" height="12" rx="2" fill="#d99b38"/><text x="${padL + 138}" y="20">静态名义 Advisor</text>
  <rect x="${padL + 265}" y="10" width="12" height="12" rx="2" fill="#147a72"/><text x="${padL + 283}" y="20">自适应初滑 + CBF 安全护盾</text>
</g></svg></section>
<section><h2>总线传输延迟退化曲线（0–75 ms）</h2>
<svg viewBox="0 0 ${LW} ${LH}" role="img" aria-label="传输延迟退化曲线">
${[0, 50, 100].map(v => `<line x1="${lpL}" y1="${ly(v).toFixed(1)}" x2="${LW - lpR}" y2="${ly(v).toFixed(1)}" stroke="#e3eae7"/><text x="${lpL - 8}" y="${(ly(v) + 4).toFixed(1)}" text-anchor="end" font-size="11" font-family="Consolas,monospace" fill="#5a7070">${v}%</text>`).join('')}
${[0, 25, 50, 75].map(ms => `<text x="${lx(ms).toFixed(1)}" y="${LH - 14}" text-anchor="middle" font-size="11" font-family="Consolas,monospace" fill="#5a7070">${ms} ms</text>`).join('')}
${lineFor('open_loop')}${lineFor('static_advisor')}${lineFor('adaptive_shielded')}
</svg></section>
<section><p class="note">${esc(rep.disclaimer)}</p></section>
</main></body></html>`;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const tIdx = args.indexOf('--trials');
  const sIdx = args.indexOf('--seed');
  const hIdx = args.indexOf('--html');
  const trials = tIdx >= 0 && args[tIdx + 1] ? Number(args[tIdx + 1]) : 20;
  const seed = sIdx >= 0 && args[sIdx + 1] ? Number(args[sIdx + 1]) : 2026;
  const rep = Sim2Real.runSim2RealSuite({ trialsPerRegime: trials, seed });

  if (hIdx >= 0 && args[hIdx + 1]) {
    const out = path.resolve(args[hIdx + 1]);
    if (!args.includes('--force') && fs.existsSync(out)) {
      console.error(`Refuse overwrite: ${out}`);
      process.exitCode = 1;
    } else {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, buildHtmlReport(rep), 'utf8');
      console.log(`created ${out}`);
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
