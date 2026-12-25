#!/usr/bin/env node
// CLI & zero-script CSP SVG polar contour report generator for Active Tactile Exploration (GP-NBV).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Exploration = require('../src/exploration');

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function formatMarkdown(rep) {
  const lines = [
    `# Active Tactile Exploration · 主动触觉轮廓重建与信息增益 NBV 评测 (${rep.touches_budget} touches)`,
    '',
    '| Hidden Shape | Sequential Arc RMSE | Random Probe RMSE | **GP-NBV Active RMSE** | GP Uncertainty Drop | Recommended Antipodal Grasp |',
    '|---|---:|---:|---:|---:|---|'
  ];
  for (const s of rep.shapes) {
    const seq = s.results.sequential_arc;
    const rnd = s.results.random_probe;
    const gp = s.results.gp_nbv_active;
    const g = gp.recommended_grasp;
    lines.push(
      `| ${s.short} (\`${s.id}\`) | ${seq.rmse_mm} mm | ${rnd.rmse_mm} mm | **${gp.rmse_mm} mm** | ${gp.uncertainty_reduction_pct}% | ${g ? `${g.axis_deg[0]}°/${g.axis_deg[1]}° (span ${g.estimated_span_mm} mm)` : '—'} |`
    );
  }
  lines.push(
    `| **Mean Across 4 Shapes** | ${rep.summary.sequential_arc.mean_rmse_mm} mm | ${rep.summary.random_probe.mean_rmse_mm} mm | **${rep.summary.gp_nbv_active.mean_rmse_mm} mm** | **${rep.summary.gp_nbv_active.mean_uncertainty_reduction_pct}%** | Read-only safe axis |`,
    '',
    `> ${rep.disclaimer}`
  );
  return lines.join('\n');
}

function polarPolygon(radii, cx, cy, scale) {
  return radii.map((r, i) => {
    const rad = (i * Exploration.BIN_DEG * Math.PI) / 180;
    return `${(cx + r * scale * Math.cos(rad)).toFixed(1)},${(cy - r * scale * Math.sin(rad)).toFixed(1)}`;
  }).join(' ');
}

function buildHtmlReport(rep) {
  const cards = rep.shapes.map(s => {
    const gp = s.results.gp_nbv_active;
    const cx = 140, cy = 140, scale = 1.95;
    const hi = gp.mean_mm.map((m, i) => m + 2 * gp.std_mm[i]);
    const truePts = polarPolygon(gp.true_contour_mm, cx, cy, scale);
    const meanPts = polarPolygon(gp.mean_mm, cx, cy, scale);
    const hiPts = polarPolygon(hi, cx, cy, scale);
    const dots = gp.touch_history.map(pt => {
      const rad = (pt.angle_deg * Math.PI) / 180;
      const x = cx + pt.radius_mm * scale * Math.cos(rad);
      const y = cy - pt.radius_mm * scale * Math.sin(rad);
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.6" fill="${pt.keep_out ? '#c9412b' : '#106e66'}" stroke="#fff" stroke-width="1.2"/>`;
    }).join('');
    let graspLine = '';
    if (gp.recommended_grasp) {
      const [a1, a2] = gp.recommended_grasp.axis_deg;
      const r1 = (a1 * Math.PI) / 180, r2 = (a2 * Math.PI) / 180;
      const x1 = cx + 56 * scale * Math.cos(r1), y1 = cy - 56 * scale * Math.sin(r1);
      const x2 = cx + 56 * scale * Math.cos(r2), y2 = cy - 56 * scale * Math.sin(r2);
      graspLine = `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#d98a26" stroke-width="2" stroke-dasharray="5 3"/>`;
    }
    return `<article class="card"><h3>${esc(s.short)} · RMSE ${gp.rmse_mm} mm</h3>
      <svg viewBox="0 0 280 280" role="img" aria-label="${esc(s.short)} 极坐标触觉重建图">
        <circle cx="${cx}" cy="${cy}" r="${(35 * scale).toFixed(1)}" fill="none" stroke="#e5ece9"/>
        <circle cx="${cx}" cy="${cy}" r="${(50 * scale).toFixed(1)}" fill="none" stroke="#edf2f0"/>
        <polygon points="${hiPts}" fill="rgba(20,122,114,0.14)" stroke="none"/>
        <polygon points="${truePts}" fill="none" stroke="#5f7778" stroke-width="1.8" stroke-dasharray="4 3"/>
        <polygon points="${meanPts}" fill="rgba(20,122,114,0.12)" stroke="#147a72" stroke-width="2.4"/>
        ${graspLine}${dots}
      </svg>
      <p>不确定性收敛 ${gp.uncertainty_reduction_pct}% · 推荐抓握轴 ${gp.recommended_grasp ? `${gp.recommended_grasp.axis_deg[0]}°/${gp.recommended_grasp.axis_deg[1]}°` : '—'}</p>
    </article>`;
  }).join('');

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Tactile Grip Lab · 主动触觉轮廓重建 (GP-NBV) 报告</title>
<style>body{margin:0;background:#f4f6f2;color:#173234;font:14px/1.6 "Helvetica Neue",Arial,"Noto Sans CJK SC",sans-serif}main{width:min(960px,94%);margin:24px auto 40px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px;margin-top:16px}.card{background:#fff;border:1px solid #dfe7e4;border-radius:10px;padding:16px;text-align:center}.card h3{margin:0 0 8px;font-size:15px}svg{width:100%;max-width:280px;height:auto;background:#fbfcfa;border:1px solid #e5ece9;border-radius:8px}.note{font-size:12.5px;color:#516666}</style>
</head><body><main>
<h1>Active Tactile Exploration · 环形 GP 轮廓重建与信息增益 NBV 报告</h1>
<p class="note">触探预算：${rep.touches_budget} 次接触 · 灰虚线=真实轮廓 · 青实线=GP后验均值 · 浅青影=+2σ置信带 · 橙虚线=推荐安全对向抓握轴 · 红点=边缘/把手避让区</p>
<div class="grid">${cards}</div>
<p class="note">${esc(rep.disclaimer)}</p>
</main></body></html>`;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const tIdx = args.indexOf('--touches');
  const hIdx = args.indexOf('--html');
  const touches = tIdx >= 0 && args[tIdx + 1] ? Number(args[tIdx + 1]) : 12;
  const rep = Exploration.runExplorationBenchmark({ touches });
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
  } else {
    console.log(formatMarkdown(rep));
  }
}

module.exports = { formatMarkdown, buildHtmlReport };
