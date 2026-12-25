#!/usr/bin/env node
// Real-time throughput, p50/p95/p99 latency & heap-stability profiler.
// Zero dependencies; uses high-resolution process.hrtime.bigint() timers.
'use strict';
const Grip = require('../src/grip');
const Lab = require('../src/lab');
const Hand = require('../src/hand');
const Pipeline = require('../src/pipeline');
const Semantic = require('../src/semantic');
const { Monitor } = require('../src/monitor');

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function measure(name, frames, fn, budgetMs = 10.0) {
  // Warm up JIT for 20 iterations
  for (let i = 0; i < 20; i++) fn(i);
  const heapBefore = process.memoryUsage().heapUsed;
  const times = new Array(frames);
  const tStart = process.hrtime.bigint();
  for (let i = 0; i < frames; i++) {
    const a = process.hrtime.bigint();
    fn(i + 20);
    const b = process.hrtime.bigint();
    times[i] = Number(b - a) / 1e6;
  }
  const totalMs = Number(process.hrtime.bigint() - tStart) / 1e6;
  const heapAfter = process.memoryUsage().heapUsed;
  times.sort((x, y) => x - y);
  const p50 = percentile(times, 50);
  const p95 = percentile(times, 95);
  const p99 = percentile(times, 99);
  const max = times[times.length - 1] || 0;
  const meanHz = totalMs > 0 ? (frames * 1000) / totalMs : 0;
  return {
    workload: name,
    frames,
    p50_ms: Number(p50.toFixed(3)),
    p95_ms: Number(p95.toFixed(3)),
    p99_ms: Number(p99.toFixed(3)),
    max_ms: Number(max.toFixed(3)),
    sustained_hz: Math.round(meanHz),
    heap_delta_MB: Number(((heapAfter - heapBefore) / (1024 * 1024)).toFixed(2)),
    budget_ms: budgetMs,
    within_100hz_budget: p99 < budgetMs
  };
}

function runStress(frames = 400) {
  const pinchCfg = { model: 'pinch', mu: 0.6, load_N: 2.943, factor: 1.4, limit_N: 8, limit_Pa: 120000, rate_N_s: 2 };
  const pinchFrames = Array.from({ length: 32 }, (_, i) => Lab.frame(pinchCfg, i * 25, 4.0 + 0.1 * Math.sin(i / 4)));
  const pinchAdv = new Grip.Advisor(pinchCfg);
  let t1 = 0;
  const w1 = measure('advisor_pinch_24x16 (768 taxels)', frames, i => {
    const f = { ...pinchFrames[i & 31], t_ms: t1 };
    t1 += 25;
    pinchAdv.step(f, f.t_ms);
  });

  const handCfg = Hand.buildConfig('shadow_5f', { load_N: 2.5, mu: 0.55 });
  const handFrames = Array.from({ length: 16 }, (_, i) => Lab.frame(handCfg, i * 25, 4.4));
  const handAdv = new Grip.Advisor(handCfg);
  let t2 = 0;
  const w2 = measure('dexterous_5f_hand (1920 taxels + 3D)', frames, i => {
    const f = { ...handFrames[i & 15], t_ms: t2 };
    t2 += 25;
    const r = handAdv.step(f, f.t_ms);
    Hand.analyzeHand('shadow_5f', f, r, { mu: 0.55, load_N: 2.5 });
  });

  const pipe = new Pipeline.TactilePipeline({ version: 1, config: pinchCfg });
  let t3 = 0;
  const w3 = measure('full_pipeline_vla (Advisor+3D+Peel+Comp+Tokens)', frames, i => {
    const f = { ...pinchFrames[i & 31], t_ms: t3 };
    t3 += 25;
    const step = pipe.step(f, f.t_ms);
    Semantic.tokenizeStep(step);
  });

  const mon = new Monitor('synthetic', 0, { maxFrames: 256 });
  mon.ingest({ version: 1, clock: 'monotonic', epoch: 1, config: pinchCfg }, 0);
  let t4 = 25, seq = 0;
  const w4 = measure('monitor_live_ingest (rotation + 3D + peel)', frames, i => {
    const f = { ...pinchFrames[i & 31], t_ms: t4, epoch: 1, seq: seq++ };
    mon.ingest(f, t4);
    t4 += 25;
  });

  const results = [w1, w2, w3, w4];
  return {
    ok: results.every(r => r.within_100hz_budget),
    node_version: process.version,
    platform: `${process.platform}/${process.arch}`,
    frames_per_workload: frames,
    results
  };
}

function formatMarkdown(rep) {
  const lines = [
    `# Tactile Grip Lab · 实时性能与延迟压力评测 (${rep.node_version}, ${rep.platform})`,
    '',
    '| Workload | p50 (ms) | p95 (ms) | p99 (ms) | Sustained Hz | 100 Hz Budget (<10 ms) |',
    '|---|---:|---:|---:|---:|:---:|'
  ];
  for (const r of rep.results) {
    lines.push(`| ${r.workload} | ${r.p50_ms.toFixed(3)} | ${r.p95_ms.toFixed(3)} | ${r.p99_ms.toFixed(3)} | ${r.sustained_hz} Hz | ${r.within_100hz_budget ? 'PASS' : 'FAIL'} |`);
  }
  return lines.join('\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const fIdx = args.indexOf('--frames');
  const frames = fIdx >= 0 && args[fIdx + 1] ? Math.max(50, Math.min(5000, Number(args[fIdx + 1]))) : 400;
  const rep = runStress(frames);
  if (args.includes('--json')) console.log(JSON.stringify(rep, null, 2));
  else console.log(formatMarkdown(rep));
  if (!rep.ok) process.exitCode = 1;
}

module.exports = { runStress, formatMarkdown };
