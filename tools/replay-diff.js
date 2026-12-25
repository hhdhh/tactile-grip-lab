#!/usr/bin/env node
// A/B Tactile Recording & Policy Diff Analyzer.
// Compares two recordings (--a / --b) OR evaluates one recording under two Advisor configs
// (--input + --mu-a/--mu-b, --sf-a/--sf-b, --limit-pa-a/--limit-pa-b) frame by frame.
// Zero dependencies; read-only research analysis.
'use strict';
const fs = require('node:fs');
const { parse, replay } = require('../src/lab');

const DISCLAIMER = 'read_only_replay_diff_analysis_not_hardware_certified';

function loadRecording(file) {
  if (!file || !fs.statSync(file).isFile() || fs.statSync(file).size > 10 * 1024 * 1024) {
    throw new Error(`Expected a recording file up to 10 MiB: ${file}`);
  }
  return parse(fs.readFileSync(file, 'utf8'));
}

function applyOverrides(rec, ov = {}) {
  const copy = structuredClone(rec);
  copy.config = { ...(copy.config || {}) };
  if (ov.mu != null && Number.isFinite(ov.mu)) copy.config.mu = ov.mu;
  if (ov.safety_factor != null && Number.isFinite(ov.safety_factor)) copy.config.safety_factor = ov.safety_factor;
  if (ov.limit_Pa != null && Number.isFinite(ov.limit_Pa)) copy.config.limit_Pa = ov.limit_Pa;
  return copy;
}

function maxNextN(res) {
  if (!Array.isArray(res?.next_N) || !res.next_N.length) return null;
  return Math.max(...res.next_N.map(Number));
}

function isIntervention(state) {
  return state === 'RAISE' || state === 'BLOCK' || state === 'FAULT';
}

function diffRecordings(recA, recB, meta = {}) {
  const rowsA = replay(recA);
  const rowsB = replay(recB);
  const n = Math.min(rowsA.length, rowsB.length);
  const transitions = {};
  const stateCountsA = {};
  const stateCountsB = {};
  let sameState = 0;
  let firstDivergence = null;
  let firstIntA = null;
  let firstIntB = null;
  let maxNextDelta = 0;
  let maxReqDelta = 0;
  let nullAdviceA = 0;
  let nullAdviceB = 0;

  for (let i = 0; i < n; i++) {
    const a = rowsA[i];
    const b = rowsB[i];
    const tMs = recA.frames[i]?.t_ms ?? recB.frames[i]?.t_ms ?? i;
    const fNo = recA.frames[i]?.frame_no ?? i;

    stateCountsA[a.state] = (stateCountsA[a.state] || 0) + 1;
    stateCountsB[b.state] = (stateCountsB[b.state] || 0) + 1;
    if (!Array.isArray(a.next_N)) nullAdviceA += 1;
    if (!Array.isArray(b.next_N)) nullAdviceB += 1;

    if (firstIntA === null && isIntervention(a.state)) firstIntA = { idx: i, frame_no: fNo, t_ms: tMs, state: a.state };
    if (firstIntB === null && isIntervention(b.state)) firstIntB = { idx: i, frame_no: fNo, t_ms: tMs, state: b.state };

    if (a.state === b.state) {
      sameState += 1;
    } else {
      const key = `${a.state}->${b.state}`;
      transitions[key] = (transitions[key] || 0) + 1;
      if (!firstDivergence) {
        firstDivergence = {
          idx: i,
          frame_no: fNo,
          t_ms: tMs,
          state_a: a.state,
          reason_a: a.reason || null,
          state_b: b.state,
          reason_b: b.reason || null
        };
      }
    }

    const na = maxNextN(a);
    const nb = maxNextN(b);
    if (na !== null && nb !== null) {
      maxNextDelta = Math.max(maxNextDelta, Math.abs(nb - na));
    }
    if (Number.isFinite(a.required_N) && Number.isFinite(b.required_N)) {
      maxReqDelta = Math.max(maxReqDelta, Math.abs(b.required_N - a.required_N));
    }
  }

  const leadDelta = (firstIntA && firstIntB) ? Number((firstIntA.t_ms - firstIntB.t_ms).toFixed(1)) : null;

  return {
    label_a: meta.label_a || 'Config A',
    label_b: meta.label_b || 'Config B',
    frames_compared: n,
    frames_a: rowsA.length,
    frames_b: rowsB.length,
    agreement_pct: n ? Number(((sameState / n) * 100).toFixed(1)) : 100,
    divergent_frames: n - sameState,
    state_counts_a: stateCountsA,
    state_counts_b: stateCountsB,
    transitions,
    first_divergence: firstDivergence,
    first_intervention_a: firstIntA,
    first_intervention_b: firstIntB,
    // Positive lead_time_delta_ms means B intervened earlier than A.
    b_lead_time_ms: leadDelta,
    max_next_N_delta: Number(maxNextDelta.toFixed(3)),
    max_required_N_delta: Number(maxReqDelta.toFixed(3)),
    null_advice_frames: { a: nullAdviceA, b: nullAdviceB },
    disclaimer: DISCLAIMER
  };
}

function formatMarkdown(res) {
  const lines = [
    '# Tactile Replay A/B Diff Report',
    '',
    `- **A**: ${res.label_a} (${res.frames_a} frames, null-advice ${res.null_advice_frames.a})`,
    `- **B**: ${res.label_b} (${res.frames_b} frames, null-advice ${res.null_advice_frames.b})`,
    `- **Agreement**: ${res.agreement_pct}% (${res.frames_compared - res.divergent_frames}/${res.frames_compared} frames identical, ${res.divergent_frames} divergent)`,
    `- **Max \`next_N\` delta**: ${res.max_next_N_delta} N (max \`required_N\` delta: ${res.max_required_N_delta} N)`,
    `- **B intervention lead time**: ${res.b_lead_time_ms === null ? 'N/A' : `${res.b_lead_time_ms} ms`}`,
    ''
  ];

  if (res.first_divergence) {
    const d = res.first_divergence;
    lines.push(`- **First divergence**: frame #${d.frame_no} @ ${d.t_ms} ms (\`${d.state_a}\` -> \`${d.state_b}\`)`, '');
  }

  lines.push('| State Transition (A -> B) | Frames |', '|---|---:|');
  const keys = Object.keys(res.transitions).sort();
  if (!keys.length) lines.push('| *(identical decisions)* | 0 |');
  else for (const k of keys) lines.push(`| \`${k}\` | ${res.transitions[k]} |`);

  lines.push('', `> ${res.disclaimer}`);
  return lines.join('\n');
}

function parseCli(argv) {
  const out = { json: false, ovA: {}, ovB: {} };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--json') out.json = true;
    else if (k === '--a' && v) { out.a = v; i++; }
    else if (k === '--b' && v) { out.b = v; i++; }
    else if ((k === '--input' || k === '-i') && v) { out.input = v; i++; }
    else if (k === '--mu-a' && v) { out.ovA.mu = Number(v); i++; }
    else if (k === '--mu-b' && v) { out.ovB.mu = Number(v); i++; }
    else if (k === '--sf-a' && v) { out.ovA.safety_factor = Number(v); i++; }
    else if (k === '--sf-b' && v) { out.ovB.safety_factor = Number(v); i++; }
    else if (k === '--limit-pa-a' && v) { out.ovA.limit_Pa = Number(v); i++; }
    else if (k === '--limit-pa-b' && v) { out.ovB.limit_Pa = Number(v); i++; }
  }
  return out;
}

if (require.main === module) {
  try {
    const opts = parseCli(process.argv.slice(2));
    let recA, recB, meta;
    if (opts.a && opts.b) {
      recA = applyOverrides(loadRecording(opts.a), opts.ovA);
      recB = applyOverrides(loadRecording(opts.b), opts.ovB);
      meta = { label_a: opts.a, label_b: opts.b };
    } else if (opts.input) {
      const base = loadRecording(opts.input);
      recA = applyOverrides(base, opts.ovA);
      recB = applyOverrides(base, opts.ovB);
      meta = {
        label_a: `${opts.input} (mu=${recA.config?.mu ?? 'default'}, sf=${recA.config?.safety_factor ?? 'default'})`,
        label_b: `${opts.input} (mu=${recB.config?.mu ?? 'default'}, sf=${recB.config?.safety_factor ?? 'default'})`
      };
    } else {
      throw new Error('Usage: node tools/replay-diff.js --input <file> --mu-a 0.5 --mu-b 0.3 [--json] | --a <fileA> --b <fileB>');
    }
    const report = diffRecordings(recA, recB, meta);
    if (opts.json) console.log(JSON.stringify(report, null, 2));
    else console.log(formatMarkdown(report));
  } catch (err) {
    console.error('Replay diff failed:', err.message);
    process.exitCode = 1;
  }
}

module.exports = { diffRecordings, applyOverrides, formatMarkdown, DISCLAIMER };
