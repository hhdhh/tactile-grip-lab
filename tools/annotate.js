#!/usr/bin/env node
// Automated tactile recording event annotator & self-contained CSP-safe SVG timeline report.
// Runs recordings through TactilePipeline (Advisor + Wrench + Incipient + Compliance + Hand).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Lab = require('../src/lab');
const Pipeline = require('../src/pipeline');

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function annotateRecording(data, opts = {}) {
  const run = Pipeline.runRecording(data, opts);
  const events = [];
  const segments = [];
  let prevSig = null;

  for (const s of run.steps) {
    const peakKpa = Number((Math.max(...s.result.pads.map(p => p.peak_Pa)) / 1000).toFixed(2));
    const normalN = Number(s.result.pads[0].normal_N.toFixed(3));
    const codes = s.risk.triggers.map(t => `${t.source}:${t.code}`);
    const sig = `${s.risk.level}|${s.result.state}|${codes.join(',')}`;

    if (segments.length && segments.at(-1).level === s.risk.level) {
      const seg = segments.at(-1);
      seg.end_index = s.index;
      seg.end_t_ms = s.t_ms;
      seg.frames++;
    } else {
      segments.push({
        level: s.risk.level,
        start_index: s.index,
        end_index: s.index,
        start_t_ms: s.t_ms,
        end_t_ms: s.t_ms,
        frames: 1
      });
    }

    if (sig !== prevSig) {
      events.push({
        index: s.index,
        frame_no: s.index + 1,
        t_ms: s.t_ms,
        risk_level: s.risk.level,
        advisor_state: s.result.state,
        advisory_safe: s.risk.advisory_safe,
        normal_N: normalN,
        peak_kPa: peakKpa,
        triggers: s.risk.triggers
      });
      prevSig = sig;
    }
  }

  return {
    version: 1,
    summary: run.summary,
    segments,
    events,
    series: run.steps.map(s => ({
      index: s.index,
      t_ms: s.t_ms,
      risk: s.risk.level,
      state: s.result.state,
      normal_N: Number(s.result.pads[0].normal_N.toFixed(3)),
      required_N: Number.isFinite(s.result.required_N) ? Number(s.result.required_N.toFixed(3)) : null,
      peak_kPa: Number((Math.max(...s.result.pads.map(p => p.peak_Pa)) / 1000).toFixed(2)),
      torque_Nmm: s.analyses.wrench ? s.analyses.wrench.torque_residual_mag_Nmm : 0,
      peel_mm_s: s.analyses.incipient
        ? Math.max(...s.analyses.incipient.pads.map(p => p.peel_speed_mm_s))
        : 0
    })),
    disclaimer: Pipeline.DISCLAIMER
  };
}

function renderTimelineHtml(ann, title = 'Tactile Grip Lab · 触觉事件标注时间轴') {
  const W = 920, padL = 62, padR = 24, plotW = W - padL - padR;
  const n = ann.series.length;
  const xAt = i => padL + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const riskCol = { SAFE: '#1a8076', CAUTION: '#d99a2b', INTERVENE: '#d96b27', HALT_ADVICE: '#c9412b' };

  // Ribbon segments
  const segW = n <= 1 ? plotW : plotW / n;
  const ribbonRects = ann.series.map((pt, i) =>
    `<rect x="${(padL + i * segW).toFixed(1)}" y="18" width="${Math.max(2, segW + 0.5).toFixed(1)}" height="18" fill="${riskCol[pt.risk] || '#607878'}"/>`
  ).join('');

  function linePath(vals, maxVal, yTop, h) {
    let d = '';
    vals.forEach((v, i) => {
      if (!Number.isFinite(v)) return;
      const x = xAt(i).toFixed(1);
      const y = (yTop + h - Math.min(1, Math.max(0, v / maxVal)) * h).toFixed(1);
      d += (d ? ' L' : 'M') + `${x},${y}`;
    });
    return d;
  }

  const maxN = Math.max(2, ...ann.series.map(p => Math.max(p.normal_N, p.required_N || 0))) * 1.15;
  const maxP = Math.max(20, ...ann.series.map(p => p.peak_kPa)) * 1.15;
  const maxT = Math.max(10, ...ann.series.map(p => p.torque_Nmm)) * 1.15;

  const pNormal = linePath(ann.series.map(p => p.normal_N), maxN, 58, 72);
  const pReq = linePath(ann.series.map(p => p.required_N), maxN, 58, 72);
  const pPeak = linePath(ann.series.map(p => p.peak_kPa), maxP, 152, 72);
  const pTorque = linePath(ann.series.map(p => p.torque_Nmm), maxT, 246, 72);

  const eventRows = ann.events.map(e => `<tr>
    <td>#${e.frame_no}</td><td>${e.t_ms} ms</td>
    <td><span class="badge" style="background:${riskCol[e.risk_level] || '#556'}">${esc(e.risk_level)}</span></td>
    <td>${esc(e.advisor_state)}</td>
    <td>${e.normal_N.toFixed(2)} N</td><td>${e.peak_kPa.toFixed(1)} kPa</td>
    <td>${esc(e.triggers.map(t => `${t.source}:${t.code}`).join(' · ') || '—')}</td>
  </tr>`).join('\n');

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${esc(title)}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f6f2;color:#173234;font:14px/1.55 "Helvetica Neue",Arial,"Noto Sans CJK SC",sans-serif}
main{width:min(980px,94%);margin:24px auto 40px}section{background:#fff;border:1px solid #e2e8e5;border-radius:10px;padding:20px;margin-top:16px}
h1{margin:0 0 6px;font-size:24px}h2{margin:0 0 12px;font-size:16px}.meta{color:#526766;font-size:13px}
svg{width:100%;height:auto;display:block;background:#fbfcfa;border:1px solid #e5ebe8;border-radius:6px}
table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}th,td{text-align:left;padding:7px 9px;border-bottom:1px solid #ebefed}
th{background:#f3f6f4;color:#274746}.badge{display:inline-block;padding:2px 7px;border-radius:4px;color:#fff;font:600 11px Consolas,monospace}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:14px}.card{background:#f4f7f5;padding:12px;border-radius:6px}
.card strong{display:block;font:600 22px Consolas,monospace;color:#14383b}
</style></head><body><main>
<h1>${esc(title)}</h1>
<p class="meta">总帧数 ${ann.summary.frames} · 首个暂停建议帧：${ann.summary.first_halt_index >= 0 ? `#${ann.summary.first_halt_index + 1}` : '无'} · 只读研究标注报告，非真机控制器</p>
<div class="cards">
  <div class="card">SAFE<strong>${ann.summary.risk_counts.SAFE}</strong></div>
  <div class="card">CAUTION<strong>${ann.summary.risk_counts.CAUTION}</strong></div>
  <div class="card">INTERVENE<strong>${ann.summary.risk_counts.INTERVENE}</strong></div>
  <div class="card">HALT_ADVICE<strong>${ann.summary.risk_counts.HALT_ADVICE}</strong></div>
</div>
<section><h2>多轨同步触觉时间轴</h2>
<svg viewBox="0 0 ${W} 340" role="img" aria-label="触觉多轨同步时间轴">
  <text x="8" y="31" font-size="11" fill="#476060">风险带</text>${ribbonRects}
  <text x="8" y="72" font-size="11" fill="#476060">法向力</text>
  <rect x="${padL}" y="58" width="${plotW}" height="72" fill="none" stroke="#dde5e2"/>
  <path d="${pReq}" fill="none" stroke="#c05a2c" stroke-width="1.8" stroke-dasharray="5 4"/>
  <path d="${pNormal}" fill="none" stroke="#136961" stroke-width="2.2"/>
  <text x="${W - padR}" y="53" text-anchor="end" font-size="10" fill="#506666">max ${maxN.toFixed(1)} N</text>
  <text x="8" y="166" font-size="11" fill="#476060">峰压</text>
  <rect x="${padL}" y="152" width="${plotW}" height="72" fill="none" stroke="#dde5e2"/>
  <path d="${pPeak}" fill="none" stroke="#245d75" stroke-width="2.1"/>
  <text x="${W - padR}" y="147" text-anchor="end" font-size="10" fill="#506666">max ${maxP.toFixed(0)} kPa</text>
  <text x="8" y="260" font-size="11" fill="#476060">3D 力矩</text>
  <rect x="${padL}" y="246" width="${plotW}" height="72" fill="none" stroke="#dde5e2"/>
  <path d="${pTorque}" fill="none" stroke="#b94a23" stroke-width="2.0"/>
  <text x="${W - padR}" y="241" text-anchor="end" font-size="10" fill="#506666">max ${maxT.toFixed(1)} N·mm</text>
</svg></section>
<section><h2>自动标注事件切换表（${ann.events.length} 条）</h2>
<table><thead><tr><th>帧号</th><th>时间戳</th><th>融合风险</th><th>Advisor</th><th>首面法向力</th><th>峰值压强</th><th>触发来源</th></tr></thead>
<tbody>${eventRows}</tbody></table></section>
</main></body></html>`;
}

function main() {
  const args = process.argv.slice(2);
  let input = null, outJson = null, outHtml = null, force = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--out') outJson = path.resolve(args[++i] || '');
    else if (a === '--html') outHtml = path.resolve(args[++i] || '');
    else if (a === '--force') force = true;
    else if (!a.startsWith('-') && !input) input = path.resolve(a);
    else throw new Error('Usage: node tools/annotate.js <recording.json|jsonl> [--out timeline.json] [--html timeline.html] [--force]');
  }
  if (!input) throw new Error('Usage: node tools/annotate.js <recording.json|jsonl> [--out timeline.json] [--html timeline.html] [--force]');
  const parsed = Lab.parse(fs.readFileSync(input, 'utf8'));
  const ann = annotateRecording(parsed);
  if (outJson) {
    if (!force && fs.existsSync(outJson)) throw new Error(`Refuse overwrite: ${outJson}`);
    fs.writeFileSync(outJson, JSON.stringify(ann, null, 2) + '\n', 'utf8');
  }
  if (outHtml) {
    if (!force && fs.existsSync(outHtml)) throw new Error(`Refuse overwrite: ${outHtml}`);
    fs.writeFileSync(outHtml, renderTimelineHtml(ann, `触觉事件标注 · ${path.basename(input)}`), 'utf8');
  }
  if (!outJson && !outHtml) console.log(JSON.stringify(ann, null, 2));
}

if (require.main === module) {
  try { main(); } catch (err) { console.error(err.message); process.exitCode = 1; }
}

module.exports = { annotateRecording, renderTimelineHtml };
