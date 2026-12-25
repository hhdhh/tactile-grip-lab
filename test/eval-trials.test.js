'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { evaluateTrialsCsv, formatLatex, DISCLAIMER } = require('../tools/eval-trials');

const root = path.resolve(__dirname, '..');

test('eval-trials strictly rejects empty header-only examples/trials.csv without fabricating results', () => {
  const emptyCsv = fs.readFileSync(path.join(root, 'examples/trials.csv'), 'utf8');
  assert.throws(() => evaluateTrialsCsv(emptyCsv), /No trial rows found/);

  const cli = spawnSync(process.execPath, [path.join(root, 'tools/eval-trials.js'), path.join(root, 'examples/trials.csv')], { cwd: root, encoding: 'utf8' });
  assert.equal(cli.status, 1);
  assert.ok(cli.stderr.includes('No trial rows found'));
});

test('eval-trials computes exact Wilson 95% CI, lead-time medians, and worst-case extremes on synthetic demo CSV', () => {
  const demoCsv = fs.readFileSync(path.join(root, 'examples/trials-synthetic-demo.csv'), 'utf8');
  const rep = evaluateTrialsCsv(demoCsv);
  assert.equal(rep.total_trials, 12);
  assert.equal(rep.synthetic_only_detected, true);
  assert.equal(rep.disclaimer, DISCLAIMER);

  const byGrp = Object.fromEntries(rep.groups.map(g => [g.control_group, g]));
  assert.equal(byGrp.fixed_force.drops, 4);
  assert.equal(byGrp.fixed_force.clean_success_pct, 0);
  assert.equal(byGrp.tactile_margin.drops, 0);
  assert.equal(byGrp.tactile_margin.clean_success_pct, 100);
  assert.equal(byGrp.tactile_margin.alarm_events.true_positive, 4);
  assert.equal(byGrp.tactile_margin.alarm_events.false_alarm, 0);
  assert.ok(byGrp.tactile_margin.alarm_events.lead_time_median_ms > 200);
  assert.equal(byGrp.tactile_margin.extremes.worst_peak_kPa, 89.1);
  assert.ok(formatLatex(rep).includes('\\begin{table}'));
});
