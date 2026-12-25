#!/usr/bin/env node
// Bench-Trial Statistical Evaluator for examples/trials.csv schema (docs/VALIDATION.md Section C).
// Computes exact Wilson 95% CIs, slip-alarm TP/FP/FN & lead-time distribution (truth - alarm),
// and worst-case force/pressure/displacement extremes without hiding tail risks behind averages.
// Strictly refuses empty header-only CSVs — never fabricates physical trial results.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { wilsonCI95 } = require('../src/sim2real');

const DISCLAIMER = 'bench_trial_statistical_evaluator_reports_input_csv_only_never_fabricates_hardware_data';
const REQUIRED_COLS = [
  'trial_id', 'split', 'control_group', 'slip_truth_ms', 'alarm_ms',
  'max_displacement_mm', 'max_pad_N', 'peak_Pa', 'delay_ms',
  'limit_violation', 'dropped', 'damaged', 'aborted'
];

function parseCsvLine(line) {
  const out = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseBool(v) {
  if (!v) return false;
  const s = v.toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

function parseOptNum(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function evaluateTrialsCsv(csvText) {
  const lines = String(csvText).replace(/\r\n/g, '\n').split('\n').filter(l => l.trim().length > 0);
  if (!lines.length) throw new Error('Empty CSV file');
  const header = parseCsvLine(lines[0]);
  for (const col of REQUIRED_COLS) {
    if (!header.includes(col)) throw new Error(`Missing required column: ${col}`);
  }
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCsvLine(lines[i]);
    const rec = {};
    header.forEach((h, idx) => { rec[h] = vals[idx] ?? ''; });
    if (rec.trial_id) rows.push(rec);
  }
  if (!rows.length) {
    throw new Error('No trial rows found in CSV (header-only template; record physical or labeled synthetic trials before running eval-trials)');
  }

  const buckets = new Map();
  for (const r of rows) {
    const key = `${r.split || 'unspecified'}::${r.control_group || 'unspecified'}`;
    if (!buckets.has(key)) buckets.set(key, { split: r.split || 'unspecified', control_group: r.control_group || 'unspecified', rows: [] });
    buckets.get(key).rows.push(r);
  }

  const groups = [];
  for (const b of buckets.values()) {
    const n = b.rows.length;
    let drops = 0, damages = 0, limitViols = 0, aborts = 0, cleanSuccess = 0;
    let tp = 0, fp = 0, fn = 0;
    const leads = [], maxPads = [], peaksPa = [], disps = [], delays = [];

    for (const r of b.rows) {
      const dr = parseBool(r.dropped);
      const dm = parseBool(r.damaged);
      const lv = parseBool(r.limit_violation);
      const ab = parseBool(r.aborted);
      if (dr) drops++;
      if (dm) damages++;
      if (lv) limitViols++;
      if (ab) aborts++;
      if (!dr && !dm && !lv && !ab) cleanSuccess++;

      const tTruth = parseOptNum(r.slip_truth_ms);
      const tAlarm = parseOptNum(r.alarm_ms);
      if (tTruth !== null && tAlarm !== null) { tp++; leads.push(tTruth - tAlarm); }
      else if (tTruth === null && tAlarm !== null) fp++;
      else if (tTruth !== null && tAlarm === null) fn++;

      const mp = parseOptNum(r.max_pad_N); if (mp !== null) maxPads.push(mp);
      const pp = parseOptNum(r.peak_Pa); if (pp !== null) peaksPa.push(pp);
      const dp = parseOptNum(r.max_displacement_mm); if (dp !== null) disps.push(dp);
      const dl = parseOptNum(r.delay_ms); if (dl !== null) delays.push(dl);
    }

    groups.push({
      split: b.split,
      control_group: b.control_group,
      trials: n,
      clean_success: cleanSuccess,
      clean_success_pct: Number(((cleanSuccess / n) * 100).toFixed(1)),
      clean_success_ci95_pct: wilsonCI95(cleanSuccess, n),
      drops,
      drop_rate_pct: Number(((drops / n) * 100).toFixed(1)),
      drop_ci95_pct: wilsonCI95(drops, n),
      damages,
      limit_violations: limitViols,
      aborts,
      alarm_events: {
        true_positive: tp,
        false_alarm: fp,
        missed_slip: fn,
        lead_time_median_ms: median(leads) !== null ? Number(median(leads).toFixed(1)) : null,
        lead_time_min_ms: leads.length ? Number(Math.min(...leads).toFixed(1)) : null,
        lead_time_max_ms: leads.length ? Number(Math.max(...leads).toFixed(1)) : null
      },
      extremes: {
        worst_pad_N: maxPads.length ? Number(Math.max(...maxPads).toFixed(2)) : null,
        worst_peak_kPa: peaksPa.length ? Number((Math.max(...peaksPa) / 1000).toFixed(1)) : null,
        worst_displacement_mm: disps.length ? Number(Math.max(...disps).toFixed(2)) : null,
        max_delay_ms: delays.length ? Number(Math.max(...delays).toFixed(1)) : null
      }
    });
  }

  const syntheticOnly = rows.every(r =>
    (r.split || '').toLowerCase().includes('synthetic') || (r.notes || '').toLowerCase().includes('synthetic')
  );

  return {
    total_trials: rows.length,
    synthetic_only_detected: syntheticOnly,
    groups,
    disclaimer: DISCLAIMER
  };
}

function formatMarkdown(rep) {
  const lines = [
    `# Tactile Bench-Trial Statistical Report (${rep.total_trials} trials${rep.synthetic_only_detected ? ' · SYNTHETIC DEMO ONLY' : ''})`,
    '',
    '| Split | Control Group | N | Clean Success (Wilson 95% CI) | Drops | TP/FP/FN | Lead Time med [min, max] | Worst Pad / Peak / Slip |',
    '|---|---|---:|---|---:|---|---|---|'
  ];
  for (const g of rep.groups) {
    const a = g.alarm_events;
    const e = g.extremes;
    const leadStr = a.lead_time_median_ms !== null ? `${a.lead_time_median_ms} [${a.lead_time_min_ms}, ${a.lead_time_max_ms}] ms` : '—';
    lines.push(
      `| \`${g.split}\` | \`${g.control_group}\` | ${g.trials} | **${g.clean_success_pct}%** [${g.clean_success_ci95_pct[0]}, ${g.clean_success_ci95_pct[1]}] | ${g.drops} (${g.drop_rate_pct}%) | ${a.true_positive}/${a.false_alarm}/${a.missed_slip} | ${leadStr} | ${e.worst_pad_N ?? '—'} N / ${e.worst_peak_kPa ?? '—'} kPa / ${e.worst_displacement_mm ?? '—'} mm |`
    );
  }
  lines.push('', `> ${rep.disclaimer}`);
  return lines.join('\n');
}

function formatLatex(rep) {
  const rows = rep.groups.map(g =>
    `    ${g.split.replace(/_/g, '\\_')} & ${g.control_group.replace(/_/g, '\\_')} & ${g.trials} & ${g.clean_success_pct}\\% [${g.clean_success_ci95_pct[0]}, ${g.clean_success_ci95_pct[1]}] & ${g.drops} & ${g.extremes.worst_peak_kPa ?? '--'} & ${g.extremes.worst_displacement_mm ?? '--'} \\\\`
  );
  return [
    '\\begin{table}[t]',
    '  \\centering',
    `  \\caption{Bench-Trial Evaluation Summary ($N=${rep.total_trials}$, Wilson 95\\% CI and worst-case extremes).}`,
    '  \\begin{tabular}{llccccc}',
    '    \\toprule',
    '    Split & Control Group & $N$ & Clean Success (95\\% CI) & Drops & Max kPa & Max Slip (mm) \\\\',
    '    \\midrule',
    ...rows,
    '    \\bottomrule',
    '  \\end{tabular}',
    '\\end{table}'
  ].join('\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const file = args.find(a => !a.startsWith('--'));
  if (!file) {
    console.error('Usage: node tools/eval-trials.js <trials.csv> [--json|--latex]');
    process.exitCode = 1;
  } else {
    try {
      const rep = evaluateTrialsCsv(fs.readFileSync(path.resolve(file), 'utf8'));
      if (args.includes('--json')) console.log(JSON.stringify(rep, null, 2));
      else if (args.includes('--latex')) console.log(formatLatex(rep));
      else console.log(formatMarkdown(rep));
    } catch (err) {
      console.error(err.message);
      process.exitCode = 1;
    }
  }
}

module.exports = { evaluateTrialsCsv, formatMarkdown, formatLatex, DISCLAIMER };
